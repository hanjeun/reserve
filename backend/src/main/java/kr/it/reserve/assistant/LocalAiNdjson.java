package kr.it.reserve.assistant;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.ObjectWriter;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.io.OutputStream;
import java.io.UncheckedIOException;
import java.util.Map;
import java.util.concurrent.TimeUnit;

final class LocalAiNdjson {
    private static final ObjectWriter JSON = new ObjectMapper().writer();
    private final OutputStream output;
    private final LocalAiMetrics metrics;
    private final long started = System.nanoTime();
    private boolean hasContent;
    private long lastWrite;

    LocalAiNdjson(HttpServletResponse response, LocalAiMetrics metrics) throws IOException {
        this.metrics = metrics;
        response.setContentType("application/x-ndjson;charset=UTF-8");
        response.setHeader("Cache-Control", "no-store, no-transform");
        response.setHeader("X-Accel-Buffering", "no");
        output = response.getOutputStream();
        response.flushBuffer();
        lastWrite = System.nanoTime();
    }

    synchronized void event(String type, String field, Object value) {
        event(type, Map.of("type", type, field, value));
    }

    synchronized void error(LocalAiFailure failure) {
        event("error", Map.of("type", "error", "status", failure.getStatus().value(),
                "code", failure.reason().name(), "message", failure.getMessage(), "retryAfterSeconds", failure.retryAfterSeconds()));
    }

    private void event(String type, Map<String, ?> payload) {
        try {
            output.write(JSON.writeValueAsBytes(payload));
            flushLine();
            if (metrics != null && ("delta".equals(type) || "done".equals(type))) {
                long elapsed = lastWrite - started;
                if (!hasContent) {
                    metrics.firstContent.record(elapsed, TimeUnit.NANOSECONDS);
                    hasContent = true;
                }
                if ("done".equals(type)) metrics.verified.record(elapsed, TimeUnit.NANOSECONDS);
            }
        } catch (IOException disconnected) {
            throw new UncheckedIOException(disconnected);
        }
    }

    synchronized void heartbeat() {
        if (System.nanoTime() - lastWrite < TimeUnit.SECONDS.toNanos(2)) return;
        try { flushLine(); }
        catch (IOException disconnected) { throw new UncheckedIOException(disconnected); }
    }

    private void flushLine() throws IOException {
        output.write('\n');
        output.flush();
        lastWrite = System.nanoTime();
    }
}
