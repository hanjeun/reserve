package kr.it.reserve.store.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpServer;
import kr.it.reserve.global.error.StoreException;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.http.HttpStatus;

import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.URLDecoder;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;

import static java.nio.charset.StandardCharsets.UTF_8;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class JusoAddressSearchTest {
    private final ObjectMapper mapper = new ObjectMapper();
    private final List<String> requests = new CopyOnWriteArrayList<>();
    private HttpServer server;
    private URI endpoint;
    private JusoAddressSearch search;

    @BeforeEach
    void start() throws IOException {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.start();
        endpoint = URI.create("http://127.0.0.1:" + server.getAddress().getPort() + "/search");
        search = new JusoAddressSearch(mapper, "example+/=", endpoint);
    }

    @AfterEach
    void stop() {
        server.stop(0);
    }

    @Test
    void postsEncodedFieldsAndKeepsOnlyDistinctUsableAddresses() {
        stub(200, """
                {"results":{"common":{"errorCode":"0","totalCount":"4"},"juso":[
                    {"roadAddrPart1":"검증로 1","roadAddr":"검증로 1 (검증관)","jibunAddr":"검증동 1",
                     "zipNo":"01234","bdNm":"검증관","bdMgtSn":"unused","x":"127","y":"37"},
                    {"roadAddrPart1":"검증로 1","jibunAddr":"검증동 1","zipNo":"01234","bdNm":"검증관"},
                    {"roadAddrPart1":"검증로 2","zipNo":"invalid"},
                    {"roadAddrPart1":"검증로 3","zipNo":"04567","bdNm":null}
                ]}}
                """);
        assertThat(search.search("  검증로 & 1  ")).containsExactly(
                new JusoAddressSearch.Address("검증로 1", "검증동 1", "01234", "검증관"),
                new JusoAddressSearch.Address("검증로 3", "", "04567", ""));
        assertThat(requests).hasSize(1);
        assertThat(requests.getFirst()).startsWith("POST /search application/x-www-form-urlencoded")
                .contains("confmKey=example%2B%2F%3D", "currentPage=1&countPerPage=10&resultType=json");
        assertThat(URLDecoder.decode(requests.getFirst(), UTF_8)).contains("keyword=검증로 & 1&");
    }

    @Test
    void shortOrOversizedQueriesAndMissingConfigurationNeverCallTheProvider() {
        stub(200, "{}");
        assertThat(search.search(" 가 ")).isEmpty();
        assertThat(search.search("a".repeat(81))).isEmpty();
        assertThatThrownBy(() -> new JusoAddressSearch(mapper, "  ", endpoint).search("검증로"))
                .isInstanceOfSatisfying(StoreException.class,
                        e -> assertThat(e.getStatus()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE));
        assertThat(requests).isEmpty();
    }

    @ParameterizedTest
    @ValueSource(strings = {"0", "E0006", "E0015"})
    void emptyOrInsufficientlySpecificQueriesHaveNoCandidates(String code) {
        stub(200, """
                {"results":{"common":{"errorCode":"%s","totalCount":"0"},"juso":null}}
                """.formatted(code));
        assertThat(search.search("검증시")).isEmpty();
    }

    @ParameterizedTest
    @ValueSource(strings = {"E0001", "E0014", "-999", "0"})
    void providerOrFormatErrorsAreNotAnEmptySuccessAndDoNotExposeTheBody(String code) {
        stub(200, """
                {"results":{"common":{"errorCode":"%s","errorMessage":"private","totalCount":"1"},"juso":[]}}
                """.formatted(code));
        assertThatThrownBy(() -> search.search("검증로"))
                .isInstanceOfSatisfying(StoreException.class,
                        e -> assertThat(e.getStatus()).isEqualTo(HttpStatus.BAD_GATEWAY))
                .hasMessage("주소 검색에 실패했어요.");
    }

    @ParameterizedTest
    @ValueSource(ints = {200, 429})
    void backsOffLocallyWithoutReplayingThrottledRequests(int status) {
        var clock = new AtomicLong();
        var provider = new JusoHttp(1, clock::get);
        stub(status, """
                {"results":{"common":{"errorCode":"E0007","errorMessage":"private"}}}
                """);
        for (long second : List.of(0L, 1L, 4L, 5L)) {
            clock.set(TimeUnit.SECONDS.toNanos(second));
            assertThatThrownBy(() -> provider.request(mapper, endpoint, "query=synthetic"))
                    .isInstanceOfSatisfying(StoreException.class,
                            e -> assertThat(e.getStatus()).isEqualTo(HttpStatus.TOO_MANY_REQUESTS))
                    .hasMessageNotContaining("private");
        }
        assertThat(requests).hasSize(2);
    }

    @Test
    void rejectsExcessConcurrentRequestsAndReleasesCapacityAfterFailure() throws Exception {
        var provider = new JusoHttp(1, System::nanoTime);
        var entered = new CountDownLatch(1);
        var resume = new CountDownLatch(1);
        server.createContext("/", exchange -> {
            try (exchange) {
                entered.countDown();
                try {
                    resume.await(3, TimeUnit.SECONDS);
                } catch (InterruptedException interrupted) {
                    Thread.currentThread().interrupt();
                }
                exchange.sendResponseHeaders(503, -1);
            }
        });
        Runnable attempt = () -> provider.request(mapper, endpoint, "query=synthetic");
        try (var workers = java.util.concurrent.Executors.newVirtualThreadPerTaskExecutor()) {
            var first = workers.submit(attempt);
            try {
                assertThat(entered.await(3, TimeUnit.SECONDS)).isTrue();
                assertThatThrownBy(attempt::run).isInstanceOfSatisfying(StoreException.class,
                        e -> assertThat(e.getStatus()).isEqualTo(HttpStatus.TOO_MANY_REQUESTS));
            } finally {
                resume.countDown();
            }
            assertThatThrownBy(first::get).hasCauseInstanceOf(StoreException.class);
        }
        assertThatThrownBy(attempt::run).isInstanceOfSatisfying(StoreException.class,
                e -> assertThat(e.getStatus()).isEqualTo(HttpStatus.BAD_GATEWAY));
    }

    @Test
    void doesNotForwardTheKeyOnRedirect() {
        stub(307, "redirect");
        assertThatThrownBy(() -> search.search("검증로")).isInstanceOf(StoreException.class);
        assertThat(requests).hasSize(1);
    }

    private void stub(int status, String body) {
        server.createContext("/", exchange -> {
            try (exchange) {
                requests.add(exchange.getRequestMethod() + " " + exchange.getRequestURI() + " "
                        + exchange.getRequestHeaders().getFirst("Content-Type") + " "
                        + new String(exchange.getRequestBody().readAllBytes(), UTF_8));
                if (status == 307) exchange.getResponseHeaders().add("Location", "/other");
                byte[] payload = body.getBytes(UTF_8);
                exchange.sendResponseHeaders(status, payload.length);
                exchange.getResponseBody().write(payload);
            }
        });
    }
}
