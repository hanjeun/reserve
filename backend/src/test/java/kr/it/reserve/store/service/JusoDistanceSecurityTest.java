package kr.it.reserve.store.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpServer;
import kr.it.reserve.store.dto.StoreResponse;
import kr.it.reserve.store.entity.Store;
import kr.it.reserve.store.entity.StoreStatus;
import kr.it.reserve.store.repository.StoreRepository;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.mock.env.MockEnvironment;

import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.URI;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;

import static java.nio.charset.StandardCharsets.UTF_8;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.within;
import static org.mockito.Mockito.*;

class JusoDistanceSecurityTest {
    private static final String ID = "00000000-0000-4000-8000-000000000001";
    private static final String PREFIX = "reserve.juso.approved-stores[0].";
    private static final String BUILDING = """
            "admCd":"0000000001","rnMgtSn":"000000000002","udrtYn":"0",
            "buldMnnm":"12","buldSlno":"0","bdMgtSn":"0000000000000000000000003"
            """;
    private static final String ROAD = """
            {"roadAddrPart1":"가상로 12","zipNo":"01234","bdNm":"검증관","jibunAddr":"가상동 1",
             "entX":"should-not-pass","entY":"should-not-pass",%s}
            """.formatted(BUILDING);
    private static final String POINT = """
            {"entX":"955123.456","entY":"1889123.456","bdNm":"private-marker",%s}
            """.formatted(BUILDING);
    private static final String KEY = "coordinate-test+/=";
    private final MockEnvironment env = new MockEnvironment()
            .withProperty("server.address", "127.0.0.1")
            .withProperty("spring.datasource.url", "jdbc:mysql://localhost:3306/synthetic")
            .withProperty("reserve.juso.distance-review-confirmed", "true")
            .withProperty("JUSO_COORD_API_KEY", KEY)
            .withProperty(PREFIX + "public-id", ID).withProperty(PREFIX + "name", "가상 가게")
            .withProperty(PREFIX + "road-address", "가상로 12").withProperty(PREFIX + "zip-code", "01234");
    private final StoreRepository stores = mock(StoreRepository.class);
    private final ObjectMapper json = new ObjectMapper().findAndRegisterModules();
    private final AtomicLong elapsed = new AtomicLong();
    private final List<String> requests = new CopyOnWriteArrayList<>();
    private final Store store = Store.builder().id(7L).publicId(ID).name("가상 가게")
            .address("가상로 12").zipCode("01234").build();
    private HttpServer stub;
    private JusoAddressSearch addresses;
    private JusoDistanceIndex index;
    private volatile String addressBody = envelope(ROAD);
    private volatile String coordinateBody = envelope(POINT);
    private volatile int coordinateStatus = 200;

    @BeforeEach
    void start() throws IOException {
        env.setActiveProfiles("local", "secret", "common");
        when(stores.findByPublicId(ID)).thenReturn(Optional.of(store));
        stub = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        stub.createContext("/", exchange -> {
            try (exchange) {
                requests.add(exchange.getRequestMethod() + " " + exchange.getRequestURI() + " "
                        + new String(exchange.getRequestBody().readAllBytes(), UTF_8));
                boolean road = exchange.getRequestURI().getPath().equals("/road");
                String body = road ? addressBody : coordinateBody;
                byte[] payload = body.getBytes(UTF_8);
                if (!road && coordinateStatus == 307) exchange.getResponseHeaders().add("Location", "/road");
                exchange.sendResponseHeaders(road ? 200 : coordinateStatus, 0);
                exchange.getResponseBody().write(payload);
            }
        });
        stub.start();
        var origin = URI.create("http://127.0.0.1:" + stub.getAddress().getPort());
        addresses = new JusoAddressSearch(json, "address-test", origin.resolve("/road"));
        index = new JusoDistanceIndex(env, stores, addresses, json, origin.resolve("/coordinate"), elapsed::get);
    }

    @AfterEach
    void stop() {
        index.stop();
        stub.stop(0);
    }

    @Test
    void entriesExpireEvenWithTheSchedulerDisabled() {
        index.load();
        elapsed.set(TimeUnit.HOURS.toNanos(24) - 1);
        assertThat(index.bands(37, 127)).hasSize(1);
        elapsed.incrementAndGet();
        assertThat(index.bands(37, 127)).isEmpty();
        assertThat(requests).hasSize(2);
    }

    @ParameterizedTest
    @CsvSource({"sentry.dsn,external", "reserve.juso.distance-review-confirmed,false",
            "reserve.juso.approved-stores[0].road-address,다른로 34",
            "reserve.juso.approved-stores[0].public-id,invalid", "JUSO_COORD_API_KEY,''"})
    void revocationCannotBeUndoneByRestoringSettingsWithoutRefresh(String setting, String value) {
        String initial = env.getProperty(setting, "");
        index.load();
        assertThat(index.bands(37, 127)).hasSize(1);
        env.setProperty(setting, value);
        assertThat(index.bands(37, 127)).isEmpty();
        env.setProperty(setting, initial);
        assertThat(index.bands(37, 127)).isEmpty();
        assertThat(requests).hasSize(2);
    }

    @Test
    void approvalIsCheckedBetweenTheTwoLookups() {
        when(stores.findByPublicId(ID)).thenReturn(Optional.of(store)).thenAnswer(invocation -> {
            env.setProperty("reserve.juso.distance-review-confirmed", "false");
            return Optional.of(store);
        });
        index.load();
        assertThat(requests).singleElement().asString().startsWith("POST /road ");
        assertThat(index.bands(37, 127)).isEmpty();
    }

    @Test
    void refreshRevokesFailedRowsWithoutDiscardingOtherReviewedStores() {
        String second = "00000000-0000-4000-8000-000000000002";
        String prefix = "reserve.juso.approved-stores[1].";
        env.withProperty(prefix + "public-id", second).withProperty(prefix + "name", "두번째")
                .withProperty(prefix + "road-address", "가상로 12").withProperty(prefix + "zip-code", "01234");
        var other = Store.builder().id(8L).publicId(second).name("두번째").address("가상로 12").zipCode("01234").build();
        when(stores.findByPublicId(second)).thenAnswer(call -> {
            coordinateStatus = 200;
            return Optional.of(other);
        });
        index.load();
        assertThat(index.bands(37, 127)).hasSize(2);
        coordinateStatus = 503;
        index.load();
        assertThat(index.bands(37, 127)).singleElement().satisfies(band -> assertThat(band.publicId()).isEqualTo(second));
        when(stores.findByPublicId(ID)).thenThrow(new IllegalStateException("private-marker"));
        index.load();
        assertThat(index.bands(37, 127)).singleElement().satisfies(band -> assertThat(band.publicId()).isEqualTo(second));
        env.withProperty("sentry.dsn", "external");
        assertThat(index.bands(37, 127)).isEmpty();
        index.load();
        env.withProperty("sentry.dsn", "");
        assertThat(index.bands(37, 127)).isEmpty();
        index.stop();
        index.load();
        assertThat(requests).hasSize(10);
    }

    @Test
    void databaseCaptureOrUncertainStatusStopsLoadingAndInvalidatesTheSnapshot() {
        var database = mock(org.springframework.jdbc.core.JdbcTemplate.class);
        var endpoint = URI.create("http://127.0.0.1:" + stub.getAddress().getPort() + "/coordinate");
        var guarded = new JusoDistanceIndex(env, stores, addresses, json, endpoint, elapsed::get, database);
        when(database.queryForObject(contains("@@GLOBAL.general_log"), eq(Boolean.class)))
                .thenReturn(false, true, true, false, true)
                .thenThrow(new IllegalStateException("unavailable"));
        guarded.load();
        assertThat(requests).isEmpty();
        guarded.load();
        assertThat(guarded.bands(37, 127)).hasSize(1);
        assertThat(guarded.bands(37, 127)).isEmpty();
        assertThat(guarded.bands(37, 127)).isEmpty();
        guarded.load();
        assertThat(guarded.bands(37, 127)).isEmpty();
        assertThat(requests).hasSize(4);
        verify(database, times(6)).queryForObject(
                argThat((String sql) -> sql.contains("@@GLOBAL.slow_query_log") && sql.contains("@@GLOBAL.performance_schema")),
                eq(Boolean.class));
    }

    @Test
    void separatesNearbyEntrancesAndRoundsAtMostHalfAMetrePerAxis() throws Exception {
        var origin = JusoDistanceCell.visitor(38, 127.5);
        var row = (com.fasterxml.jackson.databind.node.ObjectNode) json.readTree(POINT);
        var building = JusoBuilding.from(row);
        for (int metres : List.of(0, 1, 10, 99, 100, 101, 999)) {
            for (double offset : List.of(-0.501, -0.5, -0.499, 0.0, 0.499, 0.5, 0.501)) {
                row.put("entX", Double.toString(1_000_000 + metres + offset));
                row.put("entY", Double.toString(2_000_000 - offset));
                var cell = JusoDistanceCell.fromResponse(json.readTree(envelope(row.toString())).path("results"), building);
                assertThat(cell).isNotNull();
                assertThat(cell.kilometresFrom(origin) * 1_000)
                        .isCloseTo(Math.hypot(metres + offset, offset), within(Math.sqrt(0.5) + 1e-8));
            }
        }
    }

    @Test
    void diagonalAndAdjacentCellsDoNotTie() throws Exception {
        var origin = JusoDistanceCell.visitor(38, 127.5);
        assertThat(cell(1001, 2000).kilometresFrom(origin)).isEqualTo(Math.hypot(1.5, 0.5));
        assertThat(cell(1001, 2001).kilometresFrom(origin)).isEqualTo(Math.hypot(1.5, 1.5));
    }

    @Test
    void crossingACellBoundaryDoesNotJumpByOneKilometre() throws Exception {
        var left = JusoDistanceCell.visitor(38, 127.5 - 1e-7);
        var right = JusoDistanceCell.visitor(38, 127.5 + 1e-7);
        var west = cell(999, 2000);
        var east = cell(1000, 2000);
        assertThat(west.kilometresFrom(left)).isLessThan(east.kilometresFrom(left));
        assertThat(west.kilometresFrom(right)).isGreaterThan(east.kilometresFrom(right));
        assertThat(west.kilometresFrom(left)).isCloseTo(west.kilometresFrom(right), within(0.00002));
    }

    @Test
    void onlyTheReviewedBuildingIsLookedUpAndNothingIsCopiedIntoPublicFields() throws Exception {
        index.load();
        assertThat(index.bands(37, 127)).singleElement().satisfies(band -> {
            assertThat(band.publicId()).isEqualTo(ID);
            assertThat(band.kilometres()).isCloseTo(0.392163, within(0.000002));
        });
        assertThat(index.bands(35, 129)).hasSize(1);
        assertThat(index.bands(Double.NaN, 127)).isEmpty();
        assertThat(requests).hasSize(2);
        assertThat(requests.getFirst()).startsWith("POST /road confmKey=address-test&").doesNotContain("coordinate-test");
        assertThat(requests.getLast()).isEqualTo("POST /coordinate confmKey=coordinate-test%2B%2F%3D&resultType=json"
                + "&admCd=0000000001&rnMgtSn=000000000002&udrtYn=0&buldMnnm=12&buldSlno=0");
        assertThat(store.getLatitude()).isNull();
        assertThat(store.getLongitude()).isNull();
        String publicJson = json.writeValueAsString(List.of(StoreResponse.fromPublicEntity(store),
                StoreResponse.fromEntity(store), StoreResponse.fromWaitingDirectory(store, 0)));
        String addressJson = json.writeValueAsString(addresses.search("가상로 12"));
        assertThat(publicJson + addressJson).doesNotContain("entX", "entY", "private-marker", "955123", "1889123",
                "bdMgtSn", "admCd", "should-not-pass", "coordinate-test", "address-test", "kilometres");
        assertThat(requests).hasSize(3);
        assertThat(requests.getLast()).startsWith("POST /road ");
        index.stop();
        assertThat(index.bands(37, 127)).isEmpty();
    }

    @ParameterizedTest
    @CsvSource({"reserve.juso.distance-review-confirmed,false", "server.address,0.0.0.0",
            "spring.datasource.url,jdbc:mysql://localhost/local?profileSQL=true",
            "spring.datasource.hikari.jdbc-url,jdbc:mysql://other.invalid/local",
            "spring.datasource.jndi-name,jdbc/external", "spring.jpa.show-sql,true",
            "spring.jpa.properties.hibernate.show_sql,true",
            "spring.jpa.properties.hibernate.criteria.value_handling_mode,INLINE",
            "spring.datasource.url,jdbc:mysql://other.invalid/local", "sentry.dsn,configured", "SENTRY_DSN,configured",
            "jdk.httpclient.HttpClient.log,all", "JUSO_COORD_API_KEY,''", "reserve.juso.approved-stores[0].public-id,''"})
    void closesUnreviewedOrExternalPathsBeforeNetwork(String setting, String value) {
        env.setProperty(setting, value);
        index.load();
        assertThat(requests).isEmpty();
        assertThat(index.bands(37, 127)).isEmpty();
    }

    @ParameterizedTest
    @ValueSource(strings = {"blue", "green", "prod", "staging"})
    void nonLocalProfileOverridesLocalSettings(String profile) {
        env.setActiveProfiles("local", profile);
        index.load();
        verifyNoInteractions(stores);
        assertThat(requests).isEmpty();
    }

    @Test
    void keyAloneCannotEnableLookups() {
        var keyOnly = new MockEnvironment().withProperty("JUSO_COORD_API_KEY", KEY)
                .withProperty("server.address", "127.0.0.1")
                .withProperty("spring.datasource.url", "jdbc:mysql://localhost:3306/synthetic");
        keyOnly.setActiveProfiles("local");
        var disabled = new JusoDistanceIndex(keyOnly, stores, addresses, json,
                URI.create("http://127.0.0.1:" + stub.getAddress().getPort() + "/coordinate"));
        disabled.load();
        keyOnly.setProperty("reserve.juso.distance-review-confirmed", "true");
        disabled.load();
        verifyNoInteractions(stores);
        assertThat(requests).isEmpty();
    }

    @Test
    @ExtendWith(OutputCaptureExtension.class)
    void redirectsOversizeAndMalformedResponsesFailWithoutForwardingOrLogging(CapturedOutput output) {
        coordinateStatus = 307;
        index.load();
        assertThat(requests).hasSize(2);
        assertThat(index.bands(37, 127)).isEmpty();
        coordinateStatus = 200;
        coordinateBody = " ".repeat(256 * 1024) + envelope(POINT);
        index.load();
        assertThat(index.bands(37, 127)).isEmpty();
        coordinateBody = "private-marker " + KEY;
        index.load();
        assertThat(requests).hasSize(6);
        assertThat(output.getAll()).doesNotContain(KEY, "private-marker", "955123", "1889123", "가상로", "address-test");
    }

    @Test
    void mismatchedHiddenPersonalOrAlreadyLocatedStoresDoNotLeaveTheServer() {
        store.setStatus(StoreStatus.BANNED);
        index.load();
        store.setStatus(StoreStatus.ACTIVE);
        store.setDeletedAt(LocalDateTime.now());
        index.load();
        store.setDeletedAt(null);
        store.setAddress("다른로 34");
        index.load();
        store.setAddress("가상로 12");
        store.setLatitude(37.0);
        index.load();
        when(stores.findByPublicId(ID)).thenReturn(Optional.of(Store.builder().publicId(ID).personalRegistration(true)
                .name("가상 가게").address("가상로 12").zipCode("01234").build()));
        index.load();
        assertThat(requests).isEmpty();
    }

    @Test
    void duplicateApprovalsNeverTriggerLookups() {
        for (String property : List.of("public-id", "name", "road-address", "zip-code")) {
            env.setProperty("reserve.juso.approved-stores[1]." + property, env.getRequiredProperty(PREFIX + property));
        }
        index.load();
        assertThat(requests).isEmpty();
        verifyNoInteractions(stores);
    }

    @Test
    void anAmbiguousOrIncompleteBuildingMatchDoesNotTriggerCoordinateLookup() {
        addressBody = envelope(ROAD, ROAD.replace("000000000002", "000000000007"));
        index.load();
        addressBody = envelope(ROAD.replace("01234", "56789"));
        index.load();
        addressBody = envelope(ROAD.replace("000000000002", "invalid&extra=1"));
        index.load();
        addressBody = envelope(ROAD).replace("\"totalCount\":\"1\"", "\"totalCount\":1.1");
        index.load();
        addressBody = envelope(ROAD).replace("\"totalCount\":\"1\"", "\"totalCount\":\"11\"");
        index.load();
        assertThat(requests).hasSize(5).allMatch(line -> line.startsWith("POST /road "));
        assertThat(index.bands(37, 127)).isEmpty();
    }

    @Test
    void invalidProviderRowsNeverReuseThePreviousLocation() {
        index.load();
        assertThat(index.bands(37, 127)).hasSize(1);
        for (String broken : List.of(envelope(POINT, POINT), envelope(POINT.replace("000000000002", "000000000007")),
                envelope(POINT.replace("955123.456", "NaN")), envelope(POINT.replace("1889123.456", "37.123")),
                envelope(POINT.replace("955123.456", "1889123.456")), envelope(POINT).replace("\"0\",\"totalCount", "\"E0001\",\"totalCount"),
                envelope(POINT).replace("\"entX\":", "\"entX\":\"invalid\",\"entX\":"),
                envelope(POINT) + "{}", "", "private-marker not json")) {
            coordinateBody = broken;
            index.load();
            assertThat(index.bands(37, 127)).isEmpty();
        }
    }

    @ParameterizedTest
    @CsvSource({"37,127,955,1889,326040", "35,129,1136,1668,454062", "36,125,774,1781,501590",
            "33,126,859,1446,370815", "38,127.5,1000,2000,707107", "38.4,129.3,1157,2045,525681",
            "37,131,1311,1894,288251"})
    void syntheticVisitorMatchesIndependentProjection(double lat, double lng, int east, int north,
                                                      int millimetres) throws Exception {
        // 독립적인 자오선 호장 급수로 계산한 합성 기준점과 격자 중심 사이 거리다.
        var visitor = JusoDistanceCell.visitor(lat, lng);
        var distance = cell(east, north).kilometresFrom(visitor);
        assertThat(distance).isCloseTo(millimetres / 1_000_000.0, within(0.000002));
        for (int offset : List.of(-1, 1)) {
            assertThat(distance).isLessThanOrEqualTo(cell(east + offset, north).kilometresFrom(visitor));
            assertThat(distance).isLessThanOrEqualTo(cell(east, north + offset).kilometresFrom(visitor));
        }
    }

    private JusoDistanceCell cell(int east, int north) throws Exception {
        var row = json.readTree(POINT);
        String payload = envelope(POINT.replace("955123.456", Integer.toString(east * 1000 + 500))
                .replace("1889123.456", Integer.toString(north * 1000 + 500)));
        var cell = JusoDistanceCell.fromResponse(json.readTree(payload).path("results"), JusoBuilding.from(row));
        assertThat(cell).isNotNull();
        return cell;
    }

    @Test
    void rejectsUntrustedEndpointsBeforeSendingAnyForm() {
        for (String url : List.of("https://other.invalid/", "http://business.juso.go.kr/addrlink/addrCoordApi.do",
                "https://business.juso.go.kr/addrlink/addrCoordApi.do?key=bad", "http://localhost.invalid/")) {
            assertThatThrownBy(() -> JusoHttp.post(json, URI.create(url), "confmKey=placeholder"))
                    .isInstanceOf(IllegalArgumentException.class).hasMessage("Unexpected address service endpoint");
        }
    }

    private static String envelope(String... rows) {
        return """
                {"results":{"common":{"errorCode":"0","totalCount":"%d"},"juso":[%s]}}
                """.formatted(rows.length, String.join(",", rows));
    }
}
