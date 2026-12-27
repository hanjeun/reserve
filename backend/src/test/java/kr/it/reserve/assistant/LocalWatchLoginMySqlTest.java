package kr.it.reserve.assistant;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.github.dockerjava.api.model.ExposedPort;
import com.github.dockerjava.api.model.PortBinding;
import com.github.dockerjava.api.model.Ports;
import jakarta.persistence.EntityManager;
import kr.it.reserve.email.service.EmailService;
import kr.it.reserve.global.common.ServiceTime;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.member.entity.Role;
import kr.it.reserve.member.mfa.TestAuthenticator;
import kr.it.reserve.store.entity.Store;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.context.ApplicationContextInitializer;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.ContextConfiguration;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.transaction.support.TransactionTemplate;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.mysql.MySQLContainer;
import org.testcontainers.utility.DockerImageName;

import java.net.CookieManager;
import java.net.CookiePolicy;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.file.Path;
import java.sql.DriverManager;
import java.security.SecureRandom;
import java.time.Clock;
import java.time.Duration;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.time.ZoneOffset;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.longThat;
import static org.mockito.Mockito.verify;

@Testcontainers
@DirtiesContext
@EnabledIfEnvironmentVariable(named = "RESERVE_WATCH_MYSQL_TEST", matches = "true")
@ContextConfiguration(initializers = LocalWatchLoginMySqlTest.IsolatedLocal.class)
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
        "server.address=127.0.0.1", "server.env=local", "cors.allowed-origins=http://localhost:5173",
        "reserve.ai.enabled=true", "reserve.ai.offline-only=true", "reserve.rag.enabled=false",
        "reserve.rag.store-local=false", "reserve.rag.faq-local=false", "reserve.ai.terra-enabled=false",
        "reserve.mfa.enabled=true", "reserve.redis.enabled=true", "reserve.redis.host=127.0.0.1", "reserve.scheduling.enabled=false",
        "spring.datasource.driver-class-name=com.mysql.cj.jdbc.Driver", "spring.datasource.hikari.maximum-pool-size=4",
        "spring.jpa.properties.jakarta.persistence.schema-generation.database.action=create",
        "spring.jpa.properties.hibernate.hbm2ddl.halt_on_error=true", "spring.jpa.open-in-view=false",
        "spring.mail.host=127.0.0.1", "mail.host=127.0.0.1", "mail.port=1", "logging.level.root=WARN"
})
class LocalWatchLoginMySqlTest {
    // 시험 설정을 읽은 뒤 로컬 빈만 활성화해 사용자 홈의 실제 접속 정보와 분리해요.
    static class IsolatedLocal implements ApplicationContextInitializer<ConfigurableApplicationContext> {
        @Override public void initialize(ConfigurableApplicationContext context) {
            context.getEnvironment().addActiveProfile("local");
        }
    }

    private static final String REDIS_AUTH = UUID.randomUUID().toString();
    private static PortBinding loopback(int port) {
        return new PortBinding(Ports.Binding.bindIp("127.0.0.1"), ExposedPort.tcp(port));
    }

    @Container @ServiceConnection
    static final MySQLContainer mysql = new MySQLContainer(DockerImageName.parse(
            "mysql@sha256:4af1f8815716546f5b12410f7621f37f93db8dd11a184706ef59111930b8c2ff"))
            .withDatabaseName("reserve_watch_test").withUsername("watch_test").withPassword(UUID.randomUUID().toString())
            .withCommand("--performance-schema=OFF", "--innodb-buffer-pool-size=64M", "--skip-log-bin")
            .withCreateContainerCmdModifier(cmd -> cmd.getHostConfig().withPortBindings(loopback(3306)));

    @Container
    static final GenericContainer<?> redis = new GenericContainer<>(DockerImageName.parse(
            "redis@sha256:5f2e6a105b2a8cc721911d5d29aadb032c25fe55b43e829e3d03413753ff47c2"))
            .withExposedPorts(6379).withCommand("redis-server", "--save", "", "--appendonly", "no", "--requirepass", REDIS_AUTH)
            .withCreateContainerCmdModifier(cmd -> cmd.getHostConfig().withPortBindings(loopback(6379)));

    @TempDir static Path receipts;

    @DynamicPropertySource
    static void isolatedConnections(DynamicPropertyRegistry values) {
        byte[] key = new byte[32];
        new SecureRandom().nextBytes(key);
        values.add("reserve.mfa.encryption-key", () -> Base64.getEncoder().encodeToString(key));
        values.add(LocalWatchPublication.DIRECTORY, () -> receipts.toAbsolutePath().toString());
        values.add("reserve.redis.port", () -> redis.getMappedPort(6379));
        values.add("reserve.redis.password", () -> REDIS_AUTH);
        values.add("spring.datasource.url", mysql::getJdbcUrl);
        values.add("spring.datasource.username", mysql::getUsername);
        values.add("spring.datasource.password", mysql::getPassword);
    }

    @LocalServerPort int port;
    @Autowired EntityManager entities;
    @Autowired ObjectMapper mapper;
    @Autowired TransactionTemplate tx;
    @Autowired PasswordEncoder passwords;
    @MockitoBean EmailService emails;
    @MockitoSpyBean LocalWatchTelemetry telemetry;
    private final HttpClient client = HttpClient.newBuilder()
            .cookieHandler(new CookieManager(null, CookiePolicy.ACCEPT_ORIGINAL_SERVER)).build();

    @Test
    void localProCanReadOwnBalanceWithoutAccessToManagerActions() throws Exception {
        var password = UUID.randomUUID().toString();
        var member = Member.builder().role(Role.BUSINESS).termsAgreed(true).name("프로 조회 확인")
                .businessProUntil(LocalDateTime.now(ZoneOffset.UTC).plusHours(1))
                .email("pro-" + UUID.randomUUID() + "@example.invalid").password(passwords.encode(password)).build();
        tx.executeWithoutResult(status -> entities.persist(member));
        call("POST", "/api/auth/login", Map.of("email", member.getEmail(), "password", password), 200);
        var flags = call("GET", "/api/ai/status", null, 200);
        assertThat(flags.path("available").asBoolean()).isTrue();
        assertThat(flags.path("localAutomation").asBoolean(true)).isFalse();
        assertThat(flags.path("providerName").asText("")).isBlank();
        assertThat(flags.path("credits").path("fiveHoursLimit").asInt()).isEqualTo(60);
        assertThat(flags.path("credits").path("weekLimit").asInt()).isEqualTo(300);
        assertThat(ask("내 예약 보여줘", null, null).path("privateData").asBoolean()).isTrue();
        assertThat(ask("내일 오전 11시 한 명 예약해줘", null, null).path("message").asText()).contains("프로 미리보기");
        assertThat(call("GET", "/api/ai/status", null, 200).path("credits")).isEqualTo(flags.path("credits"));
        call("GET", "/api/ai/reservation-watch", null, 403);
        assertThat(count(member)).isZero();
    }

    @Test
    @EnabledIfEnvironmentVariable(named = "RESERVE_AI_QWEN_ENABLED", matches = "true")
    void signedInMemberCanAskTheOnDeviceModelWithoutExternalCreditsOrActions() throws Exception {
        var password = UUID.randomUUID().toString();
        var member = Member.builder().role(Role.ADMIN).termsAgreed(true).name("오프라인 설명 확인")
                .email("explain-" + UUID.randomUUID() + "@example.invalid").password(passwords.encode(password)).build();
        tx.executeWithoutResult(status -> entities.persist(member));
        loginNewAdmin(member, password);
        await().atMost(Duration.ofSeconds(155)).pollInterval(Duration.ofSeconds(2)).untilAsserted(() -> {
            var flags = call("GET", "/api/ai/status", null, 200);
            assertThat(flags.path("localModel").asText()).isEqualTo("Qwen3.5 4B");
            assertThat(flags.path("providerName").asText("")).isBlank();
        });
        var before = call("GET", "/api/ai/status", null, 200).path("credits");
        for (var sample : Map.of("비 오는 날에 종이봉투가 약해지는 이유를 한 문장으로 설명해줘.", "섬유|결합|물|젖",
                "얼음이 물에 뜨는 이유를 한 문장으로 설명해 줘.", "밀도|부피").entrySet()) {
            var reply = ask(sample.getKey(), null, null);
            assertThat(reply.path("message").asText()).containsPattern(sample.getValue()).doesNotContain("기기에서");
            assertThat(reply.path("privateData").asBoolean()).isTrue();
            assertThat(reply.path("deviceExplanation").asBoolean()).isFalse();
            assertThat(reply.hasNonNull("controls") || reply.hasNonNull("bookingDraft")).isFalse();
        }
        assertThat(call("GET", "/api/ai/status", null, 200).path("credits")).isEqualTo(before);
        assertThat(count(member)).isZero();
    }

    @Test
    void realPasswordLoginSchedulesOnlyOneFreeReservationAndLogoutRevokesTheCookie() throws Exception {
        var password = UUID.randomUUID().toString();
        var member = Member.builder().role(Role.ADMIN).termsAgreed(true).name("예약 검증")
                .email("watch-" + UUID.randomUUID() + "@example.invalid").password(passwords.encode(password)).build();
        var owner = Member.builder().role(Role.BUSINESS).termsAgreed(true).name("테스트 사업자")
                .email("owner-" + UUID.randomUUID() + "@example.invalid").build();
        var store = Store.builder().name("reserve").owner(owner).bookingType(Store.BookingType.SLOT)
                .openTime(LocalTime.of(7, 0)).closeTime(LocalTime.of(21, 0)).reservationSlotMinutes(30)
                .maxCapacityPerSlot(2).autoApprovalEnabled(false).noShowDeposit(0).emailNotificationEnabled(false).build();
        tx.executeWithoutResult(status -> {
            entities.persist(member);
            entities.persist(owner);
            entities.persist(store);
            entities.persist(Store.builder().name("예약금 있음").owner(owner).bookingType(Store.BookingType.SLOT)
                    .openTime(LocalTime.of(9, 0)).closeTime(LocalTime.of(21, 0)).maxCapacityPerSlot(2)
                    .noShowDeposit(1000).emailNotificationEnabled(false).build());
            entities.persist(Store.builder().name("예약 중단").owner(owner).bookingType(Store.BookingType.SLOT)
                    .openTime(LocalTime.of(9, 0)).closeTime(LocalTime.of(21, 0)).maxCapacityPerSlot(2)
                    .reservationEnabled(false).noShowDeposit(0).emailNotificationEnabled(false).build());
        });
        String path = "/api/ai/reservation-watch";
        call("GET", path, null, 401);
        loginNewAdmin(member, password);
        JsonNode flags = call("GET", "/api/ai/status", null, 200);
        assertThat(flags.path("available").asBoolean()).isTrue();
        assertThat(flags.path("localAutomation").asBoolean()).isTrue();
        assertThat(flags.path("providerName").asText("")).isBlank();
        verifyLocalConversation(store);
        assertThat(count(member)).isZero();
        assertThat(call("GET", path, null, 200).path("state").asText()).isEqualTo("IDLE");
        var alias = "/api/v1/ai/reservation-watch";
        assertThat(call("GET", alias, null, 200, "1.0").path("state").asText()).isEqualTo("IDLE");
        call("GET", path, null, 400, "2.0");
        call("GET", alias, null, 400, "2.0");
        call("GET", path, null, 400, "invalid-version");
        call("GET", "/api/ai/status", null, 200, "2.0");
        var consent = new LinkedHashMap<String, Object>();
        var date = ServiceTime.today().plusDays(1);
        consent.put("id", UUID.randomUUID());
        consent.put("storeId", store.getId());
        consent.put("memberId", member.getId());
        consent.put("publicId", store.getPublicId());
        consent.put("name", store.getName());
        consent.put("date", date.toString());
        consent.put("from", "19:00");
        consent.put("until", "19:30");
        consent.put("guests", 2);
        consent.put("expiresAt", Clock.systemUTC().millis() + 120000);
        consent.put("applyOnceWithoutDeposit", false);
        call("POST", path, consent, 400);
        assertThat(count(member)).isZero();
        consent.put("applyOnceWithoutDeposit", true);
        call("POST", path, consent, 200);
        await().atMost(Duration.ofSeconds(20)).pollInterval(Duration.ofMillis(400)).untilAsserted(() -> {
            var result = call("GET", path, null, 200);
            assertThat(result.path("state").asText()).isEqualTo("PENDING");
            assertThat(result.path("time").asText()).startsWith("19:00");
            assertThat(result.path("id").asText()).isEqualTo(consent.get("id").toString());
        });
        assertThat(call("POST", path, consent, 200).path("state").asText()).isEqualTo("PENDING");
        var listing = call("GET", "/api/reservations/my/page", null, 200).path("content");
        assertThat(listing.size()).isEqualTo(1);
        JsonNode booking = listing.get(0);
        assertThat(booking.path("storePublicId").asText()).isEqualTo(store.getPublicId());
        assertThat(booking.path("reservationDate").asText()).isEqualTo(date.toString());
        assertThat(booking.path("guestCount").asInt()).isEqualTo(2);
        assertThat(booking.path("depositAmount").asInt(-1)).isZero();
        assertThat(booking.path("depositPaid").asBoolean(true)).isFalse();
        consent.put("id", UUID.randomUUID());
        call("POST", path, consent, 200);
        assertThat(call("DELETE", path + "/" + consent.get("id"), null, 200).path("state").asText()).isEqualTo("CANCELLED");
        assertThat(count(member)).isOne();
        await().atMost(Duration.ofSeconds(5)).untilAsserted(this::assertLocalReceipts);
        verify(telemetry).record(eq(LocalReservationWatch.State.PENDING), longThat(ns -> ns > 0));
        verify(telemetry).record(LocalReservationWatch.State.CANCELLED, 0);
        call("POST", "/api/auth/logout", Map.of(), 200);
        call("GET", path, null, 401);
    }

    private void loginNewAdmin(Member member, String password) throws Exception {
        var login = call("POST", "/api/auth/login", Map.of("email", member.getEmail(), "password", password), 200);
        assertThat(login.path("mfaRequired").asBoolean()).isTrue();
        assertThat(login.path("enrollmentRequired").asBoolean()).isTrue();
        assertThat(login.path("canDeferEnrollment").asBoolean(true)).isFalse();
        call("GET", "/api/ai/reservation-watch", null, 401);
        var setup = call("POST", "/api/auth/mfa/totp/setup", Map.of(), 200);
        var code = TestAuthenticator.currentCode(setup.path("secret").asText());
        call("POST", "/api/auth/mfa/totp/confirm", Map.of("code", code), 200);
        call("POST", "/api/auth/mfa/finish", Map.of(), 200);
    }

    private void verifyLocalConversation(Store store) throws Exception {
        String question = "내일 " + store.getName() + "에 7시 반으로 예약해줘";
        var prompt = ask(question, null, null);
        assertThat(prompt.path("message").asText()).contains("몇 명");
        var period = ask("1명", question, prompt);
        assertThat(period.path("message").asText()).contains("오전", "오후");
        var proposal = ask("오후", "1명", period);
        assertThat(proposal.at("/bookingDraft/storePublicId").asText()).isEqualTo(store.getPublicId().toString());
        assertThat(proposal.at("/bookingDraft/time").asText()).isEqualTo("19:30");
        var freeQuestion = "예약금이 무료인 가게 알려줘";
        var free = ask(freeQuestion, null, null);
        assertThat(free.path("stores").size()).isOne();
        assertThat(free.at("/stores/0/publicId").asText()).isEqualTo(store.getPublicId().toString());
        var slots = ask("내일 두 명", freeQuestion, free);
        assertThat(slots.at("/stores/0/availability/guests").asInt()).isEqualTo(2);
        assertThat(slots.path("bookingDraft").isMissingNode()).isTrue();
        var pick = ask("가게랑 시간 다 알아서 예약해줘", null, null);
        assertThat(pick.path("message").asText()).contains("추천 일정", store.getName(), "예약금 없음");
        assertThat(pick.at("/searchContext/storePublicId").asText()).isEqualTo(store.getPublicId().toString());
        assertThat(pick.path("bookingDraft").isMissingNode()).isTrue();
        assertThat(ask("지금 계절 효과 꺼줄 수 있어?", null, null).at("/controls/value").asText()).isEqualTo("off");
        assertThat(ask("너 MCP 쓸 수 있어?", null, null).path("message").asText()).contains("MCP");
    }

    private JsonNode ask(String question, String previous, JsonNode answer) throws Exception {
        var body = new LinkedHashMap<String, Object>();
        body.put("question", question);
        body.put("requestId", UUID.randomUUID());
        body.put("shareWithAi", true);
        body.put("reasoningEffort", "medium");
        body.put("supportsChatPreferences", true);
        if (previous != null) {
            body.put("previous", Map.of("question", previous, "answer", answer.path("message").asText()));
            body.put("searchContext", answer.path("searchContext"));
        }
        return call("POST", "/api/ai/turns", body, 200);
    }

    private void assertLocalReceipts() throws Exception {
        var database = receipts.resolve("watch-publications").toAbsolutePath().toString().replace('\\', '/');
        try (var connection = DriverManager.getConnection("jdbc:h2:file:" + database + ";IFEXISTS=TRUE");
             var statement = connection.createStatement();
             var rows = statement.executeQuery("SELECT outcome, received_at, completed_at FROM watch_publication ORDER BY outcome")) {
            for (String expected : java.util.List.of("CANCELLED", "PENDING")) {
                assertThat(rows.next()).isTrue();
                assertThat(rows.getString("outcome")).isEqualTo(expected);
                assertThat(rows.getObject("received_at")).isNotNull();
                assertThat(rows.getObject("completed_at")).isNotNull();
            }
            assertThat(rows.next()).isFalse();
        }
    }

    private long count(Member member) {
        return tx.execute(status -> entities.createQuery("select count(r) from Reservation r where r.member.id = :member", Long.class)
                .setParameter("member", member.getId()).getSingleResult());
    }

    private JsonNode call(String method, String path, Object body, int code) throws Exception {
        return call(method, path, body, code, null);
    }

    private JsonNode call(String method, String path, Object body, int code, String version) throws Exception {
        var request = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + path))
                .timeout(Duration.ofSeconds(10)).header("Origin", "http://localhost:5173")
                .header("Content-Type", "application/json")
                .method(method, body == null ? HttpRequest.BodyPublishers.noBody()
                        : HttpRequest.BodyPublishers.ofByteArray(mapper.writeValueAsBytes(body)));
        if (version != null) request.header("API-Version", version);
        var result = client.send(request.build(), HttpResponse.BodyHandlers.ofByteArray());
        assertThat(result.statusCode()).as("%s %s", method, path).isEqualTo(code);
        if (version != null && code == 400) {
            assertThat(result.headers().firstValue("Cache-Control")).contains("no-store");
            assertThat(mapper.readTree(result.body()).path("success").asBoolean(true)).isFalse();
            assertThat(mapper.readTree(result.body()).path("message").asText()).doesNotContain(version);
        }
        return code == 200 ? mapper.readTree(result.body()).path("data") : mapper.nullNode();
    }
}
