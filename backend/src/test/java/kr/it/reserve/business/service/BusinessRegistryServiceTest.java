package kr.it.reserve.business.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import kr.it.reserve.business.service.BusinessRegistryService.Candidate;
import kr.it.reserve.business.service.BusinessRegistryService.Check;
import kr.it.reserve.business.service.BusinessRegistryService.CheckRequest;
import kr.it.reserve.business.service.BusinessRegistryService.SearchRequest;
import kr.it.reserve.global.error.BizVerificationException;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;

import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.LongSupplier;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class BusinessRegistryServiceTest {
    private static final String NUMBER = "1234567890";
    private static final String KEY = "test+/=";
    private static final CheckRequest INPUT = new CheckRequest("123-45-67890", "합성 가게", "2020-03-14", "가나다");
    private final ObjectMapper json = new ObjectMapper();
    private final List<Request> recorded = new CopyOnWriteArrayList<>();
    private HttpServer server;
    private BusinessRegistryService service;

    @BeforeEach
    void startStub() throws IOException {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.start();
        service = service(KEY, KEY);
    }

    @AfterEach
    void stopStub() {
        server.stop(0);
    }

    @Test
    void searchesByNameAndProvinceAndOnlyReturnsTheFieldsNeededToFillTheForm() {
        stub("/ftc", 200, """
                {"resultCode":"00","totalCount":3,"items":[
                  {"bzmnNm":"합성 가게","brno":"1234567890","ctpvNm":"서울특별시","ceoNm":"외부 원문","email":"private@example.invalid"},
                  {"bzmnNm":"중복 항목","brno":"1234567890"},
                  {"bzmnNm":"번호 없음","brno":""}
                ]}
                """);

        assertThat(service.search(new SearchRequest(" 합성 가게 ", "서울특별시")))
                .containsExactly(new Candidate("합성 가게", NUMBER, "서울특별시"));
        assertThat(recorded).hasSize(1);
        Request request = recorded.getFirst();
        assertThat(request.method()).isEqualTo("GET");
        assertThat(URLDecoder.decode(request.query(), StandardCharsets.UTF_8))
                .contains("bzmnNm=합성 가게", "ctpvNm=서울특별시", "numOfRows=10", "resultType=json", "serviceKey=" + KEY);
    }

    @Test
    void searchesByNameAloneWithoutDisplayingNullFieldsOrLosingValidDuplicates() {
        stub("/ftc", 200, """
                {"resultCode":"00","totalCount":4,"items":[
                  {"bzmnNm":null,"brno":"1234567890"},
                  {"bzmnNm":"합성 가게","brno":"1234567890","dclrInstNm":null,"ctpvNm":"서울특별시"},
                  {"bzmnNm":"합성 가게 2호점","brno":"1234567891","dclrInstNm":null,"ctpvNm":null},
                  {"bzmnNm":"합성 가게 3호점","brno":null}
                ]}
                """);

        assertThat(service.search(new SearchRequest(" 합성 ", null))).containsExactly(
                new Candidate("합성 가게", NUMBER, "서울특별시"),
                new Candidate("합성 가게 2호점", "1234567891", ""));
        assertThat(recorded).hasSize(1);
        assertThat(URLDecoder.decode(recorded.getFirst().query(), StandardCharsets.UTF_8))
                .contains("bzmnNm=합성").doesNotContain("ctpvNm");
    }

    @Test
    void skipsProviderRequestsUntilTheTrimmedNameHasTwoCharacters() {
        assertThatThrownBy(() -> service.search(new SearchRequest(" ㅇ ", null)))
                .isInstanceOf(BizVerificationException.class)
                .hasMessageContaining("2자");
        assertThat(recorded).isEmpty();
    }

    @Test
    void mergesConcurrentSearchesWithTheSameTrimmedNameAndRegion() throws Exception {
        var admitted = new CountDownLatch(2);
        var registry = service(KEY, KEY, () -> {
            admitted.countDown();
            return System.nanoTime();
        });
        server.createContext("/ftc", exchange -> {
            try {
                if (!admitted.await(3, TimeUnit.SECONDS)) throw new IOException("Concurrent search timed out");
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
                throw new IOException(interrupted);
            }
            respond(exchange, 200, """
                    {"resultCode":"00","items":[{"bzmnNm":"합성 가게","brno":"1234567890"}]}
                    """);
        });
        try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
            var first = pool.submit(() -> registry.search(new SearchRequest(" 합성 ", null)));
            var second = pool.submit(() -> registry.search(new SearchRequest("합성", "")));
            assertThat(first.get()).containsExactly(new Candidate("합성 가게", NUMBER, ""));
            assertThat(second.get()).isEqualTo(first.get());
        }
        assertThat(recorded).hasSize(1);
    }

    @Test
    void separatesPublicSearchKeysAndExpiresEmptyResultsAfterOneMinute() {
        var time = new AtomicLong();
        var registry = service(KEY, KEY, time::get);
        stub("/ftc", 200, """
                {"resultCode":"00","totalCount":0,"items":[]}
                """);
        var search = new SearchRequest("합성", null);
        assertThat(registry.search(search)).isEmpty();
        registry.search(new SearchRequest("합성", "서울특별시"));
        registry.search(new SearchRequest("다른 이름", null));
        time.set(Duration.ofSeconds(59).toNanos());
        assertThat(registry.search(search)).isEmpty();
        assertThat(recorded).hasSize(3);
        time.set(Duration.ofMinutes(1).toNanos());
        registry.search(search);
        assertThat(recorded).hasSize(4);
    }

    @Test
    void doesNotCacheProviderFailuresOrRegistrationChecks() {
        stub("/ftc", 503, "{}");
        var request = new SearchRequest("합성", null);
        assertUnavailable(() -> service.search(request));
        server.removeContext("/ftc");
        stub("/ftc", 200, """
                {"resultCode":"00","items":[]}
                """);
        assertThat(service.search(request)).isEmpty();
        stub("/nts/status", 200, nts("b_stt_cd", "02"));
        assertThat(service.check(INPUT)).isEqualTo(Check.SUSPENDED);
        assertThat(service.check(INPUT)).isEqualTo(Check.SUSPENDED);
        assertThat(recorded).hasSize(4);
    }

    @Test
    void checksOperatingStatusAndRegistrationIdentityWithThePublishedRequestShapes() throws Exception {
        stub("/nts/status", 200, nts("b_stt_cd", "01"));
        stub("/nts/validate", 200, nts("valid", "01"));

        assertThat(service.check(INPUT)).isEqualTo(Check.MATCHED);
        assertThat(recorded).extracting(Request::method).containsExactly("POST", "POST");
        assertThat(json.readTree(recorded.getFirst().body()).path("b_no").get(0).asText()).isEqualTo(NUMBER);
        JsonNode fields = json.readTree(recorded.getLast().body()).path("businesses").get(0);
        assertThat(fields.path("b_no").asText()).isEqualTo(NUMBER);
        assertThat(fields.path("b_nm").asText()).isEqualTo("합성 가게");
        assertThat(fields.path("start_dt").asText()).isEqualTo("20200314");
        assertThat(fields.path("p_nm").asText()).isEqualTo("가나다");
    }

    @Test
    void doesNotSendTheRepresentativeDetailsForASuspendedBusiness() {
        stub("/nts/status", 200, nts("b_stt_cd", "02"));

        assertThat(service.check(INPUT)).isEqualTo(Check.SUSPENDED);
        assertThat(recorded).hasSize(1);
        assertThat(recorded.getFirst().body()).doesNotContain("p_nm", "가나다");
    }

    @Test
    void distinguishesARegistrationMismatchFromACheckedBusiness() {
        stub("/nts/status", 200, nts("b_stt_cd", "01"));
        stub("/nts/validate", 200, nts("valid", "02"));

        assertThat(service.check(INPUT)).isEqualTo(Check.NOT_MATCHED);
    }

    @Test
    void refusesADifferentProviderRecordAndLeavesGovernmentErrorDetailsOutOfTheResponse() {
        stub("/nts/status", 200, """
                {"status_code":"OK","data":[{"b_no":"9876543210","b_stt_cd":"01"}]}
                """);
        stub("/ftc", 403, "{\"error\":\"private provider details\"}");

        assertUnavailable(() -> service.check(INPUT));
        assertUnavailable(() -> service.search(new SearchRequest("합성 가게", null)));
    }

    @Test
    void disablesEachUnconfiguredOperationWithoutCallingTheProvider() {
        var blank = service("", "");
        assertThat(blank.capabilities().search()).isFalse();
        assertThat(blank.capabilities().check()).isFalse();
        assertUnavailable(() -> blank.search(new SearchRequest("합성 가게", null)));
        assertUnavailable(() -> blank.check(INPUT));
        assertThat(recorded).isEmpty();
    }

    @Test
    void sendsPortalEncodedKeysWithoutEncodingThemTwice() {
        var encoded = service("test%2B%2F%3D", "test%2B%2F%3D");
        stub("/ftc", 200, """
                {"resultCode":"00","totalCount":0,"items":[]}
                """);
        stub("/nts/status", 200, nts("b_stt_cd", "03"));

        assertThat(encoded.search(new SearchRequest("합성 가게", null))).isEmpty();
        assertThat(encoded.check(INPUT)).isEqualTo(Check.CLOSED);
        assertThat(recorded).hasSize(2).allSatisfy(request ->
                assertThat(URLDecoder.decode(request.query(), StandardCharsets.UTF_8)).contains("serviceKey=" + KEY));
    }

    @Test
    void onlyRequestsPlacesWhenEnabledAndNoRegistrationMatches() {
        var local = "http://127.0.0.1:" + server.getAddress().getPort();
        var combined = new BusinessRegistryService(json, KEY, KEY, local + "/nts", local + "/ftc",
                System::nanoTime, KEY, local + "/places");
        stub("/ftc", 200, "{\"resultCode\":\"00\",\"items\":[]}");
        stub("/places", 200, """
                {"documents":[
                  {"place_name":"예시 공방","road_address_name":"서울 예시로","address_name":"구 주소","phone":"000"},
                  {"place_name":"예시 공방","road_address_name":"서울 예시로"},
                  {"place_name":"예시 미용실","address_name":"대전 예시동"},
                  {"place_name":null,"address_name":"오류"}
                ]}
                """);
        assertThat(combined.search(new SearchRequest("예시", null))).isEmpty();
        var query = new SearchRequest("예시", null, true);
        var matches = combined.search(query);
        assertThat(matches).containsExactly(new Candidate("예시 공방", "", "서울 예시로"),
                new Candidate("예시 미용실", "", "대전 예시동"));
        assertThat(combined.search(query)).isEqualTo(matches);
        assertThat(recorded).hasSize(3);
        assertThat(URLDecoder.decode(recorded.getLast().query(), StandardCharsets.UTF_8))
                .contains("query=예시", "size=10").doesNotContain(KEY);
    }

    @Test
    void skipsPlacesWhenRegistrationMatches() {
        var local = "http://127.0.0.1:" + server.getAddress().getPort();
        var combined = new BusinessRegistryService(json, KEY, KEY, local + "/nts", local + "/ftc",
                System::nanoTime, KEY, local + "/places");
        stub("/ftc", 200, """
                {"resultCode":"00","items":[{"bzmnNm":"예시","brno":"1234567890"}]}
                """);
        assertThat(combined.search(new SearchRequest("예시", null, true)))
                .containsExactly(new Candidate("예시", NUMBER, ""));
        assertThat(recorded).hasSize(1);
    }

    private BusinessRegistryService service(String ntsKey, String ftcKey) {
        return service(ntsKey, ftcKey, System::nanoTime);
    }

    private BusinessRegistryService service(String ntsKey, String ftcKey, LongSupplier nanoTime) {
        String local = "http://127.0.0.1:" + server.getAddress().getPort();
        return new BusinessRegistryService(json, ntsKey, ftcKey, local + "/nts", local + "/ftc", nanoTime);
    }

    private void stub(String route, int status, String body) {
        server.createContext(route, exchange -> respond(exchange, status, body));
    }

    private void respond(HttpExchange exchange, int status, String body) throws IOException {
        try (exchange) {
            recorded.add(new Request(exchange.getRequestMethod(), exchange.getRequestURI().getRawQuery(),
                    new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8)));
            byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(status, bytes.length);
            exchange.getResponseBody().write(bytes);
        }
    }

    private static String nts(String key, String value) {
        return "{\"status_code\":\"OK\",\"data\":[{\"b_no\":\"%s\",\"%s\":\"%s\"}]}".formatted(NUMBER, key, value);
    }

    private static void assertUnavailable(Runnable operation) {
        assertThatThrownBy(operation::run)
                .isInstanceOfSatisfying(BizVerificationException.class,
                        failure -> assertThat(failure.getStatus()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE))
                .hasMessageNotContaining("private provider details")
                .hasMessageNotContaining(KEY);
    }

    private record Request(String method, String query, String body) {}
}
