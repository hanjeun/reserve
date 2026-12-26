package kr.it.reserve.assistant;

import io.micrometer.observation.Observation;
import io.micrometer.observation.ObservationHandler;
import io.micrometer.observation.ObservationRegistry;
import io.opentelemetry.api.common.AttributeKey;
import io.opentelemetry.api.trace.Span;
import io.opentelemetry.api.trace.StatusCode;
import io.opentelemetry.sdk.resources.Resource;
import io.opentelemetry.sdk.testing.exporter.InMemorySpanExporter;
import io.opentelemetry.sdk.trace.SdkTracerProvider;
import io.opentelemetry.sdk.trace.export.SimpleSpanProcessor;
import kr.it.reserve.assistant.LocalReservationWatch.State;
import kr.it.reserve.global.common.ServiceTime;
import kr.it.reserve.global.ratelimit.RateLimiter;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.dao.CannotAcquireLockException;

import java.time.Instant;
import java.time.LocalTime;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class LocalWatchTelemetryTest {
    private final ApplicationContextRunner local = new ApplicationContextRunner()
            .withPropertyValues("spring.profiles.active=local", "reserve.ai.enabled=true", "reserve.ai.offline-only=true");

    @Test
    void onlyOfflineLocalAutomationRegistersThePrivateTelemetry() {
        var context = local.withUserConfiguration(LocalWatchTelemetry.class);
        context.run(app -> {
            assertThat(app).hasSingleBean(LocalWatchTelemetry.class);
            assertThat(app).doesNotHaveBean(SdkTracerProvider.class).doesNotHaveBean(ObservationRegistry.class);
            app.getBean(LocalWatchTelemetry.class).record(State.WAITING, 20_000);
        });
        for (String profile : List.of("prod", "blue", "green", "local,prod", "local,blue", "local,green")) {
            context.withPropertyValues("spring.profiles.active=" + profile, "reserve.ai.pilot.enabled=true")
                    .run(app -> assertThat(app).doesNotHaveBean(LocalWatchTelemetry.class));
        }
        for (String disabled : List.of("reserve.ai.enabled=false", "reserve.ai.offline-only=false")) {
            context.withPropertyValues(disabled).run(app -> assertThat(app).doesNotHaveBean(LocalWatchTelemetry.class));
        }
    }

    @Test
    void tracesOnlyTheOutcomeAndMeasuredDurationWithoutAnAmbientParentOrResources() {
        var exporter = InMemorySpanExporter.create();
        try (var telemetry = new LocalWatchTelemetry(SimpleSpanProcessor.create(exporter));
             var other = SdkTracerProvider.builder().build()) {
            var parent = other.get("unrelated").spanBuilder("synthetic parent").setAttribute("private", "ignored").startSpan();
            try (var ignored = parent.makeCurrent()) {
                telemetry.record(State.CHECK_RESULT, 12_345_678);
                assertThat(Span.current()).isSameAs(parent);
            } finally {
                parent.end();
            }
            assertThat(exporter.getFinishedSpanItems()).singleElement().satisfies(span -> {
                assertThat(span.getName()).isEqualTo("reserve.ai.reservation.watch.result");
                assertThat(span.getParentSpanContext().isValid()).isFalse();
                assertThat(span.getResource()).isEqualTo(Resource.empty());
                assertThat(span.getTotalAttributeCount()).isOne();
                assertThat(span.getAttributes().asMap()).hasSize(1)
                        .containsEntry(AttributeKey.stringKey("state"), "CHECK_RESULT");
                assertThat(span.getEvents()).isEmpty();
                assertThat(span.getLinks()).isEmpty();
                assertThat(span.getStatus().getDescription()).isEmpty();
                assertThat(span.getEndEpochNanos() - span.getStartEpochNanos()).isEqualTo(12_345_678);
            });
            for (var state : List.of(State.CONFIRMED, State.PENDING, State.STOPPED, State.CANCELLED, State.EXPIRED, State.WAITING)) {
                telemetry.record(state, 0);
            }
            assertThat(exporter.getFinishedSpanItems()).extracting(span -> span.getStatus().getStatusCode())
                    .containsExactly(StatusCode.ERROR, StatusCode.OK, StatusCode.OK, StatusCode.ERROR,
                            StatusCode.UNSET, StatusCode.UNSET, StatusCode.UNSET);
        }
    }

    @Test
    void boundsTheWindowAndExcludesUntimedAndUnrelatedResultsFromThePercentile() {
        var summaries = new ArrayList<LocalWatchTelemetry.Summary>();
        var telemetry = new LocalWatchTelemetry(new LocalWatchTelemetry.Window(summaries::add));
        try (telemetry) {
            telemetry.record(State.IDLE, 0);
            telemetry.record(State.SUBMITTING, 0);
            telemetry.record(State.CONFIRMED, -1);
            telemetry.record(State.CONFIRMED, Long.MAX_VALUE);
            assertThat(summaries).isEmpty();
            for (int i = 1; i <= 65; i++) telemetry.record(State.WAITING, i);
            assertThat(summaries.getLast()).isEqualTo(new LocalWatchTelemetry.Summary(State.WAITING, 65, 64, 64, 62));
            telemetry.record(State.CANCELLED, 0);
            assertThat(summaries.getLast()).isEqualTo(new LocalWatchTelemetry.Summary(State.CANCELLED, 0, 1, 0, 0));
            telemetry.record(State.WAITING, 0);
            assertThat(summaries.getLast()).isEqualTo(new LocalWatchTelemetry.Summary(State.WAITING, 0, 63, 62, 62));
        }
        telemetry.record(State.CONFIRMED, 10);
        assertThat(summaries).hasSize(67);
    }

    @Test
    void aRetriedLookupAndAnUncertainSubmissionYieldOneTimedTraceEvenWhenBothRecordersFail() {
        var runner = mock(LocalReservationRunner.class);
        var summaries = new ArrayList<LocalWatchTelemetry.Summary>();
        var registry = ObservationRegistry.create();
        registry.observationConfig().observationHandler(new ObservationHandler<Observation.Context>() {
            @Override public boolean supportsContext(Observation.Context context) { return true; }
            @Override public void onStop(Observation.Context context) { throw new IllegalStateException("Observation unavailable"); }
        });
        local.withUserConfiguration(LocalReservationWatchController.class)
                .withBean(LocalReservationRunner.class, () -> runner)
                .withBean(RateLimiter.class, () -> mock(RateLimiter.class))
                .withBean(ObservationRegistry.class, () -> registry)
                .withBean(LocalWatchTelemetry.class, () -> new LocalWatchTelemetry(new LocalWatchTelemetry.Window(summary -> {
                    summaries.add(summary);
                    throw new IllegalStateException("Local sink unavailable");
                }))).run(app -> {
                    var controller = app.getBean(LocalReservationWatchController.class);
                    var slot = LocalTime.of(19, 30);
                    var approval = new LocalReservationWatch.Approval(UUID.randomUUID(), 4L, 9L, UUID.randomUUID().toString(),
                            "연습 공방", ServiceTime.today().plusDays(1), LocalTime.of(19, 0), LocalTime.of(20, 0),
                            2, Instant.now().plusSeconds(300).toEpochMilli(), true, null);
                    var watch = new LocalReservationWatch(approval, "synthetic-session", "192.0.2.1", 2L);
                    when(runner.next(watch)).thenThrow(new CannotAcquireLockException("busy")).thenReturn(slot);
                    when(runner.permitted(watch, slot)).thenReturn(true);
                    when(runner.apply(watch, slot)).thenThrow(new IllegalStateException("Synthetic private detail"));
                    controller.check(watch);
                    controller.check(watch);
                    verify(runner, times(2)).next(watch);
                    verify(runner).apply(watch, slot);
                    assertThat(watch.state()).isEqualTo(State.CHECK_RESULT);
                    assertThat(summaries).singleElement().satisfies(summary -> {
                        assertThat(summary.state()).isEqualTo(State.CHECK_RESULT);
                        assertThat(summary.elapsedNanos()).isPositive();
                        assertThat(summary.timed()).isOne();
                    });
                });
    }
}
