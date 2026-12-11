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
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;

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

    private BusinessRegistryService service(String ntsKey, String ftcKey) {
        String local = "http://127.0.0.1:" + server.getAddress().getPort();
        return new BusinessRegistryService(json, ntsKey, ftcKey, local + "/nts", local + "/ftc");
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
