package kr.it.reserve.assistant;

import com.fasterxml.jackson.databind.JsonNode;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.Timer;

final class LocalAiMetrics {
    private static final String CACHE_RESPONSES = "reserve.ai.cache.responses";
    private static final String CACHE_INPUT = "reserve.ai.cache.measured_input_tokens";
    private static final String TOKENS = "reserve.ai.tokens";

    private final MeterRegistry registry;
    final Timer firstContent;
    final Timer verified;

    LocalAiMetrics(MeterRegistry registry) {
        this.registry = registry;
        firstContent = registry.timer("reserve.ai.stream.duration", "stage", "first_content");
        verified = registry.timer("reserve.ai.stream.duration", "stage", "verified");
    }

    synchronized void terminal(JsonNode response) {
        String status = response.path("status").asText();
        if (!"completed".equals(status) && !"incomplete".equals(status)) return;
        var usage = response.path("usage");
        long input = count(usage.path("input_tokens"));
        var details = usage.path("input_tokens_details");
        long read = count(details.path("cached_tokens"));
        long write = count(details.path("cache_write_tokens"));
        boolean consistent = input >= 0 && read <= input && write <= input - Math.max(0, read);
        String cache = !consistent || read < 0 ? "unreported" : read == 0 ? "miss" : "hit";
        registry.counter(CACHE_RESPONSES, "result", cache).increment();
        if (consistent && read >= 0) registry.counter(CACHE_INPUT, "result", cache).increment(input);
        // 전체 수치는 서로 겹치지 않는 항목으로만 나누고, 빠진 상세 수치는 0으로 가정하지 않는다.
        if (consistent) {
            add("input_cache_read", read);
            add("input_cache_write", write);
            add(read >= 0 && write >= 0 ? "input_regular" : "input_unclassified", input - Math.max(0, read) - Math.max(0, write));
        } else {
            add("input_unclassified", input);
        }
        long output = count(usage.path("output_tokens"));
        long reasoning = count(usage.path("output_tokens_details").path("reasoning_tokens"));
        if (reasoning >= 0 && reasoning <= output) {
            add("output_other", output - reasoning);
            add("output_reasoning", reasoning);
        } else {
            add("output_unclassified", output);
        }
    }

    synchronized CacheUsage cacheUsage() {
        long hits = total(CACHE_RESPONSES, "result", "hit");
        long misses = total(CACHE_RESPONSES, "result", "miss");
        long unreported = total(CACHE_RESPONSES, "result", "unreported");
        long measuredInput = total(CACHE_INPUT, "result", "hit") + total(CACHE_INPUT, "result", "miss");
        var writes = registry.find(TOKENS).tag("kind", "input_cache_write").counter();
        return new CacheUsage(hits + misses, unreported, measuredInput, total(TOKENS, "kind", "input_cache_read"),
                writes == null ? null : (long) writes.count());
    }

    void publicFaq(String route, boolean answered) {
        registry.counter("reserve.ai.public_faq", "route", route, "result", answered ? "answered" : "abstained").increment();
    }

    void failure(String reason, int status) {
        // 스트림이 열리면 HTTP 상태는 200으로 고정돼요. 서버가 정한 분류와 실제 오류 상태만 집계해요.
        registry.counter("reserve.ai.failures", "reason", reason, "status", Integer.toString(status)).increment();
    }

    private long total(String name, String tag, String value) {
        var counter = registry.find(name).tag(tag, value).counter();
        return counter == null ? 0 : (long) counter.count();
    }

    private void add(String kind, long tokens) {
        if (tokens >= 0) registry.counter(TOKENS, "kind", kind).increment(tokens);
    }

    private static long count(JsonNode value) {
        return value.isIntegralNumber() && value.canConvertToLong() && value.longValue() >= 0 ? value.longValue() : -1L;
    }

    record CacheUsage(long measuredResponses, long unreportedResponses,
                      long measuredInputTokens, long readTokens, Long writtenTokens) {}
}
