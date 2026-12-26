package kr.it.reserve.assistant;

import io.opentelemetry.api.common.AttributeKey;
import io.opentelemetry.api.trace.StatusCode;
import io.opentelemetry.api.trace.Tracer;
import io.opentelemetry.context.Context;
import io.opentelemetry.sdk.common.Clock;
import io.opentelemetry.sdk.resources.Resource;
import io.opentelemetry.sdk.trace.ReadWriteSpan;
import io.opentelemetry.sdk.trace.ReadableSpan;
import io.opentelemetry.sdk.trace.SdkTracerProvider;
import io.opentelemetry.sdk.trace.SpanProcessor;
import jakarta.annotation.PreDestroy;
import kr.it.reserve.assistant.LocalReservationWatch.State;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.annotation.Conditional;
import org.springframework.stereotype.Component;

import java.util.ArrayDeque;
import java.util.function.Consumer;

import static java.util.concurrent.TimeUnit.NANOSECONDS;

@Component
@Conditional(AiAssistantAccess.LocalAutomation.class)
final class LocalWatchTelemetry implements AutoCloseable {
    static final String NAME = "reserve.ai.reservation.watch.result";
    private static final AttributeKey<String> STATE = AttributeKey.stringKey("state");
    private static final Logger LOG = LoggerFactory.getLogger(LocalWatchTelemetry.class);
    private final SdkTracerProvider provider;
    private final Tracer tracer;
    private volatile boolean closed;

    LocalWatchTelemetry() {
        this(new Window(summary -> LOG.info("{} state={} status={} elapsedUs={} recent={} timed={} p95Us={}",
                NAME, summary.state(), outcome(summary.state()), NANOSECONDS.toMicros(summary.elapsedNanos()),
                summary.recent(), summary.timed(), NANOSECONDS.toMicros(summary.p95Nanos()))));
    }

    LocalWatchTelemetry(SpanProcessor processor) {
        provider = SdkTracerProvider.builder().setResource(Resource.empty()).addSpanProcessor(processor).build();
        tracer = provider.get("reserve.local.watch");
    }

    void record(State state, long elapsedNanos) {
        if (closed || state == null || state == State.IDLE || state == State.SUBMITTING || elapsedNanos < 0) return;
        try {
            // 결과가 확정된 뒤 경과 시간만 재구성하고 HTTP 요청의 부모 추적이나 예외를 옮기지 않아요.
            long end = Clock.getDefault().now();
            if (elapsedNanos >= end) return;
            tracer.spanBuilder(NAME).setNoParent().setAttribute(STATE, state.name())
                    .setStartTimestamp(end - elapsedNanos, NANOSECONDS).startSpan()
                    .setStatus(outcome(state)).end(end, NANOSECONDS);
        } catch (RuntimeException ignored) {
            // 기록 장애는 재시도하거나 예약 결과로 전파하지 않아요.
        }
    }

    private static StatusCode outcome(State state) {
        return switch (state) {
            case CONFIRMED, PENDING -> StatusCode.OK;
            case STOPPED, CHECK_RESULT -> StatusCode.ERROR;
            default -> StatusCode.UNSET;
        };
    }

    @Override
    @PreDestroy
    public void close() {
        closed = true;
        provider.close();
    }

    record Summary(State state, long elapsedNanos, int recent, int timed, long p95Nanos) {}

    // 원본 스팬·식별자 없이 최근 64건만 보관하고, 직접 취소처럼 측정하지 않은 시간은 제외해요.
    static final class Window implements SpanProcessor {
        private record Sample(State state, long elapsedNanos) {}
        private final ArrayDeque<Sample> recent = new ArrayDeque<>();
        private final Consumer<Summary> report;

        Window(Consumer<Summary> report) { this.report = report; }

        @Override public boolean isStartRequired() { return false; }
        @Override public void onStart(Context parent, ReadWriteSpan span) { }
        @Override public boolean isEndRequired() { return true; }
        @Override public void onEnd(ReadableSpan span) {
            report.accept(append(State.valueOf(span.getAttribute(STATE)), span.getLatencyNanos()));
        }

        private synchronized Summary append(State state, long elapsed) {
            if (recent.size() == 64) recent.removeFirst();
            recent.addLast(new Sample(state, elapsed));
            var matching = recent.stream().filter(sample -> sample.state() == state).toList();
            long[] timed = matching.stream().mapToLong(Sample::elapsedNanos).filter(n -> n > 0).sorted().toArray();
            long p95 = timed.length == 0 ? 0 : timed[(int) Math.ceil(timed.length * .95) - 1];
            return new Summary(state, elapsed, matching.size(), timed.length, p95);
        }
    }
}
