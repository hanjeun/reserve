package kr.it.reserve.assistant;

import io.micrometer.observation.Observation;
import io.micrometer.observation.ObservationHandler;
import io.micrometer.observation.ObservationRegistry;
import io.micrometer.tracing.handler.DefaultTracingObservationHandler;
import io.micrometer.tracing.otel.bridge.OtelCurrentTraceContext;
import io.micrometer.tracing.otel.bridge.OtelTracer;
import io.opentelemetry.api.common.AttributeKey;
import io.opentelemetry.sdk.testing.exporter.InMemorySpanExporter;
import io.opentelemetry.sdk.trace.SdkTracerProvider;
import io.opentelemetry.sdk.trace.export.SimpleSpanProcessor;
import kr.it.reserve.assistant.LocalReservationWatch.State;
import kr.it.reserve.global.common.ServiceTime;
import kr.it.reserve.global.ratelimit.RateLimiter;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.dao.CannotAcquireLockException;
import org.springframework.dao.QueryTimeoutException;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.UUID;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;

class LocalWatchObservationTest {
    private static final Clock CLOCK = Clock.fixed(Instant.parse("2031-03-08T08:00:00Z"), ZoneOffset.UTC);
    private static final LocalTime SLOT = LocalTime.of(19, 30);
    private final LocalReservationRunner runner = mock(LocalReservationRunner.class);
    private final ObservationRegistry registry = ObservationRegistry.create();
    private final LocalReservationWatchController controller = new LocalReservationWatchController(
            runner, mock(RateLimiter.class), CLOCK, mock(ScheduledExecutorService.class), registry);

    @AfterEach
    void shutdown() { controller.shutdown(); }

    @Test
    void oneTerminalEventContainsOnlyTheStateAndCanFailWithoutResubmission() {
        var published = new ArrayList<Object>();
        var watch = eligible();
        var source = new LocalReservationWatchController(runner, mock(RateLimiter.class), CLOCK,
                mock(ScheduledExecutorService.class), registry, event -> {
                    published.add(event);
                    assertThat(watch.state()).isEqualTo(State.CONFIRMED);
                    controller.check(watch);
                    throw new IllegalStateException("Listener failure");
                });
        when(runner.next(watch)).thenAnswer(call -> {
            controller.check(watch);
            return SLOT;
        });
        when(runner.apply(watch, SLOT)).thenReturn(State.CONFIRMED);
        source.register(watch);
        source.check(watch);
        source.check(watch);
        source.shutdown();
        assertThat(published).containsExactly(new LocalReservationWatchController.Result(State.CONFIRMED));
        assertThat(watch.state()).isEqualTo(State.CONFIRMED);
        verify(runner).next(watch);
        verify(runner).apply(watch, SLOT);
    }

    @Test
    void limitsLockRetriesToOneReadAndNeverRetriesATimeoutOrAnExpiredApproval() {
        var busy = eligible();
        when(runner.next(busy)).thenThrow(new CannotAcquireLockException("busy"));
        controller.check(busy);
        assertThat(busy.state()).isEqualTo(State.STOPPED);
        verify(runner, times(2)).next(busy);

        var timeout = eligible();
        when(runner.next(timeout)).thenThrow(new QueryTimeoutException("late"));
        controller.check(timeout);
        assertThat(timeout.state()).isEqualTo(State.STOPPED);
        verify(runner).next(timeout);

        var expired = eligible();
        var time = mock(Clock.class);
        when(time.instant()).thenReturn(CLOCK.instant(), expired.approval.deadline());
        var source = new LocalReservationWatchController(runner, mock(RateLimiter.class), time,
                mock(ScheduledExecutorService.class), registry);
        when(runner.next(expired)).thenThrow(new CannotAcquireLockException("busy"));
        source.check(expired);
        source.shutdown();
        assertThat(expired.state()).isEqualTo(State.EXPIRED);
        verify(runner).next(expired);
        verifyNoMoreInteractions(runner);
    }

    @Test
    void emitsOnlyTheOutcomeEvenWhenTheBookingResultIsUncertain() {
        var exporter = InMemorySpanExporter.create();
        try (var provider = SdkTracerProvider.builder().addSpanProcessor(SimpleSpanProcessor.create(exporter)).build()) {
            var tracer = new OtelTracer(provider.get("watch-test"), new OtelCurrentTraceContext(), ignored -> {});
            registry.observationConfig().observationHandler(new DefaultTracingObservationHandler(tracer));
            var watch = eligible();
            when(runner.apply(watch, SLOT)).thenThrow(new IllegalStateException("Synthetic private reservation detail"));
            controller.check(watch);
            controller.check(watch);
            verify(runner).apply(watch, SLOT);
            assertThat(watch.state()).isEqualTo(State.CHECK_RESULT);
            assertThat(exporter.getFinishedSpanItems()).singleElement().satisfies(span -> {
                assertThat(span.getName()).isEqualTo("reserve.ai.reservation.watch.result");
                assertThat(span.getAttributes().size()).isEqualTo(1);
                assertThat(span.getAttributes().get(AttributeKey.stringKey("state"))).isEqualTo("CHECK_RESULT");
                assertThat(span.getEvents()).isEmpty();
                assertThat(span.getStatus().getDescription()).isEmpty();
            });
        }
    }

    @Test
    void aFailingObservationSeesTheCommittedStateAndCannotResubmit() {
        var watch = eligible();
        var stops = new AtomicInteger();
        registry.observationConfig().observationHandler(new ObservationHandler<Observation.Context>() {
            @Override public boolean supportsContext(Observation.Context context) { return true; }
            @Override public void onStop(Observation.Context context) {
                stops.incrementAndGet();
                assertThat(watch.state()).isEqualTo(State.PENDING);
                controller.check(watch);
                throw new IllegalStateException("Synthetic observation failure");
            }
        });
        when(runner.apply(watch, SLOT)).thenReturn(State.PENDING);
        controller.check(watch);
        assertThat(stops.get()).isEqualTo(1);
        assertThat(watch.state()).isEqualTo(State.PENDING);
        verify(runner).apply(watch, SLOT);
    }

    private LocalReservationWatch eligible() {
        var now = CLOCK.instant();
        var approval = new LocalReservationWatch.Approval(UUID.randomUUID(), 4L, 9L, UUID.randomUUID().toString(),
                "연습 공방", now.atZone(ServiceTime.ZONE).toLocalDate().plusDays(1), LocalTime.of(19, 0),
                LocalTime.of(20, 0), 2, now.plusSeconds(300).toEpochMilli(), true, null);
        var watch = new LocalReservationWatch(approval, "synthetic-session", "192.0.2.1", 2L);
        when(runner.next(watch)).thenReturn(SLOT);
        when(runner.permitted(watch, SLOT)).thenReturn(true);
        return watch;
    }
}
