package kr.it.reserve.store.service;

import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import kr.it.reserve.global.error.StoreException;
import org.springframework.http.HttpStatus;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.ByteBuffer;
import java.time.Duration;
import java.util.List;
import java.util.Set;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.Flow;
import java.util.concurrent.Semaphore;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.LongSupplier;

final class JusoHttp {
    private static final Set<String> ENDPOINTS = Set.of(
            "https://business.juso.go.kr/addrlink/addrLinkApi.do",
            "https://business.juso.go.kr/addrlink/addrCoordApi.do");
    private static final HttpClient CLIENT = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(3)).followRedirects(HttpClient.Redirect.NEVER)
            .proxy(HttpClient.Builder.NO_PROXY).build();

    // 가게 주소 자동완성과 격자 갱신은 각 공급자 경로별로 동시 요청과 재시도를 제한한다.
    private static final long BACKOFF_NANOS = Duration.ofSeconds(5).toNanos();
    private final Semaphore slots;
    private final LongSupplier clock;
    private final AtomicLong retryAt;

    JusoHttp(int concurrency, LongSupplier clock) {
        this.clock = clock;
        this.slots = new Semaphore(concurrency);
        this.retryAt = new AtomicLong(clock.getAsLong());
    }

    JsonNode request(ObjectMapper mapper, URI endpoint, String form) {
        if (clock.getAsLong() - retryAt.get() < 0 || !slots.tryAcquire()) throw limited();
        try {
            if (clock.getAsLong() - retryAt.get() < 0) throw limited();
            try {
                return post(mapper, endpoint, form);
            } catch (StoreException error) {
                if (error.getStatus() == HttpStatus.TOO_MANY_REQUESTS) {
                    retryAt.set(clock.getAsLong() + BACKOFF_NANOS);
                }
                throw error;
            }
        } finally {
            slots.release();
        }
    }

    private static StoreException limited() {
        return new StoreException("요청이 많아요. 잠시 후 다시 검색해주세요.", HttpStatus.TOO_MANY_REQUESTS);
    }

    static JsonNode post(ObjectMapper mapper, URI endpoint, String form) {
        // 테스트용 루프백 밖에서는 승인된 고정 경로만 호출한다.
        if (!ENDPOINTS.contains(endpoint.toString()) && !("http".equals(endpoint.getScheme())
                && "127.0.0.1".equals(endpoint.getHost()) && endpoint.getUserInfo() == null
                && endpoint.getRawQuery() == null && endpoint.getFragment() == null)) {
            throw new IllegalArgumentException("Unexpected address service endpoint");
        }
        var request = HttpRequest.newBuilder(endpoint).timeout(Duration.ofSeconds(5))
                .header("Content-Type", "application/x-www-form-urlencoded; charset=UTF-8")
                .POST(HttpRequest.BodyPublishers.ofString(form)).build();
        try {
            var response = CLIENT.send(request, info -> new LimitedBody());
            if (response.statusCode() == 429) throw limited();
            if (response.statusCode() == 200) {
                // 건물 식별자나 결과가 중복된 문서를 마지막 값으로 덮어쓰지 않는다.
                try (var parser = mapper.createParser(response.body())) {
                    parser.enable(JsonParser.Feature.STRICT_DUPLICATE_DETECTION);
                    JsonNode root = mapper.readTree(parser);
                    if (root != null && root.path("results").isObject() && parser.nextToken() == null) {
                        JsonNode results = root.path("results");
                        if ("E0007".equals(results.path("common").path("errorCode").asText())) throw limited();
                        return results;
                    }
                }
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        } catch (IOException ignored) {
            // 파싱 예외와 원문에 포함될 수 있는 주소·좌표·승인키를 전파하지 않는다.
        }
        throw new StoreException("주소 검색에 실패했어요.", HttpStatus.BAD_GATEWAY);
    }

    // Content-Length가 없는 응답도 전체 원문을 모으기 전에 제한한다.
    private static final class LimitedBody implements HttpResponse.BodySubscriber<byte[]> {
        private final HttpResponse.BodySubscriber<byte[]> body = HttpResponse.BodySubscribers.ofByteArray();
        private Flow.Subscription subscription;
        private int remaining = 256 * 1024;

        @Override public CompletionStage<byte[]> getBody() { return body.getBody(); }
        @Override public void onComplete() { body.onComplete(); }
        @Override public void onError(Throwable error) { body.onError(error); }

        @Override public void onSubscribe(Flow.Subscription subscription) {
            this.subscription = subscription;
            body.onSubscribe(subscription);
        }

        @Override public void onNext(List<ByteBuffer> buffers) {
            for (ByteBuffer buffer : buffers) {
                remaining -= buffer.remaining();
                if (remaining < 0) {
                    subscription.cancel();
                    body.onError(new IOException("Address response too large"));
                    return;
                }
            }
            body.onNext(buffers);
        }
    }
}
