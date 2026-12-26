package kr.it.reserve.member.recovery;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.Cookie;
import kr.it.reserve.config.jwt.TokenProvider;
import kr.it.reserve.config.util.SecurityUtil;
import kr.it.reserve.feed.entity.FeedPost;
import kr.it.reserve.feed.entity.FeedProfile;
import kr.it.reserve.feed.repository.FeedPostRepository;
import kr.it.reserve.feed.repository.FeedProfileRepository;
import kr.it.reserve.global.error.AuthException;
import kr.it.reserve.member.entity.AuthProvider;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.member.entity.Role;
import kr.it.reserve.member.repository.MemberRepository;
import kr.it.reserve.reservation.entity.Reservation;
import kr.it.reserve.reservation.repository.ReservationRepository;
import kr.it.reserve.store.entity.ServiceDomain;
import kr.it.reserve.store.entity.Store;
import kr.it.reserve.store.repository.StoreRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.core.io.ClassPathResource;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

import javax.sql.DataSource;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest(properties = {
        "spring.datasource.url=jdbc:h2:mem:withdrawal-recovery;MODE=MySQL;DB_CLOSE_DELAY=-1",
        "reserve.withdrawal-recovery.enabled=true", "reserve.mfa.enabled=false"
})
@AutoConfigureMockMvc
class WithdrawalRecoveryIntegrationTest {
    private static final String PROOF = "/api/member/login-methods/confirm";
    private static final String MEMBER = "/api/member/withdrawal-recovery";
    private static final String REQUESTS = MEMBER + "/requests";
    private static final String ADMIN = "/api/admin/withdrawal-recovery";
    private static final String PASSWORD = "Fixture-Password-Only-36";

    @Autowired MockMvc browser;
    @Autowired ObjectMapper mapper;
    @Autowired MemberRepository members;
    @Autowired StoreRepository stores;
    @Autowired ReservationRepository reservations;
    @Autowired FeedProfileRepository profiles;
    @Autowired FeedPostRepository posts;
    @Autowired TokenProvider tokens;
    @Autowired PasswordEncoder passwords;
    @Autowired DataSource dataSource;
    @Autowired JdbcTemplate jdbc;
    @Autowired WithdrawalRecoveryService service;

    @BeforeEach void schema() {
        new ResourceDatabasePopulator(new ClassPathResource("db/manual/withdrawal-recovery.sql")).execute(dataSource);
    }

    @Test void withdrawalDetachesTheOldAccountAndOnlyAnApprovedNewAccountCanReadTheSnapshot() throws Exception {
        String email = email();
        Member old = member(email, Role.BUSINESS);
        var original = auth(old, false);
        var anotherSession = auth(old, false);
        Store closed = stores.saveAndFlush(store(old, true));
        var reservation = reservations.saveAndFlush(Reservation.builder().store(closed).member(old)
                .reservationCode(UUID.randomUUID().toString().substring(0, 20)).reservationDate(LocalDate.now().minusDays(2))
                .reservationTime(LocalTime.NOON).status(Reservation.ReservationStatus.COMPLETED)
                .guestCount(1).specialRequest("private-reservation-note").build());
        LocalDateTime writtenAt = LocalDateTime.now(Clock.systemUTC());
        var profile = profiles.saveAndFlush(FeedProfile.mediaOwner(old, writtenAt));
        var post = FeedPost.create(profile, UUID.randomUUID().toString(), writtenAt);
        post.edit("private-post-body", null, null, null, false, writtenAt);
        posts.saveAndFlush(post);

        browser.perform(delete("/api/member/delete").servletPath("/api/member/delete").cookie(original)
                .header("Sec-Fetch-Site", "same-origin")).andExpect(status().isPreconditionRequired());
        browser.perform(send(MEMBER + "/prepare", Map.of(), original)).andExpect(status().isPreconditionRequired());
        String code = prepare(original);
        browser.perform(send(MEMBER + "/complete", Map.of("value", code), anotherSession))
                .andExpect(status().isPreconditionRequired());
        Member outsider = member(email(), Role.USER);
        var other = auth(outsider, false);
        browser.perform(send(REQUESTS, Map.of("value", code), other)).andExpect(status().isNotFound());

        complete(original, code);
        assertThat(members.findByEmail(email)).isEmpty();
        var withdrawn = members.findById(old.getId()).orElseThrow();
        assertThat(withdrawn.isDeleted()).isTrue();
        assertThat(withdrawn.getPassword()).isNull();
        assertThat(withdrawn.getName()).isEqualTo("탈퇴한 회원");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM withdrawal_recovery WHERE preparing_member_id=?", Long.class, old.getId())).isZero();
        browser.perform(read(REQUESTS, original)).andExpect(status().isUnauthorized());

        Member replacement = member(email, Role.USER);
        assertThat(replacement.getId()).isNotEqualTo(old.getId());
        var applicant = auth(replacement, false);
        JsonNode pending = data(browser.perform(send(REQUESTS, Map.of("value", code), applicant))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.status").value("PENDING")).andReturn());
        String id = pending.get("id").asText();
        browser.perform(send(REQUESTS, Map.of("value", code), applicant))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.id").value(id));
        browser.perform(send(REQUESTS, Map.of("value", code), other)).andExpect(status().isNotFound());
        browser.perform(read(REQUESTS + "/" + id, applicant)).andExpect(status().isNotFound());
        browser.perform(read(ADMIN, applicant)).andExpect(status().isForbidden());

        var reviewer = member(email(), Role.ADMIN);
        assertThatThrownBy(() -> auth(reviewer, false)).isInstanceOf(AuthException.class);
        // 관리자 세션 발급 단계에서 차단되더라도 복구 API 자체의 추가 인증 검사를 유지한다.
        var weak = UsernamePasswordAuthenticationToken.authenticated(reviewer, null,
                java.util.List.of(new SimpleGrantedAuthority("ROLE_ADMIN")));
        weak.setDetails(new SecurityUtil.OAuthAuthenticationDetails(null, "PASSWORD"));
        browser.perform(get(ADMIN).servletPath(ADMIN).with(authentication(weak))).andExpect(status().isForbidden());
        var admin = auth(reviewer, true);
        browser.perform(read(ADMIN, admin)).andExpect(status().isOk()).andExpect(jsonPath("$.data.items[0].storeSetups").value(1));
        browser.perform(send(ADMIN + "/" + id + "/decision", Map.of("decision", "APPROVE"), admin))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.status").value("APPROVED"));
        browser.perform(send(ADMIN + "/" + id + "/decision", Map.of("decision", "APPROVE"), admin))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.status").value("APPROVED"));
        browser.perform(send(ADMIN + "/" + id + "/decision", Map.of("decision", "REJECT"), admin))
                .andExpect(status().isConflict());
        browser.perform(read(REQUESTS + "/" + id, other)).andExpect(status().isNotFound());
        var details = data(browser.perform(read(REQUESTS + "/" + id, applicant)).andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.data.stores[0].serviceDomain").value("SPORTS"))
                .andExpect(jsonPath("$.data.stores[0].openTime").value("09:00"))
                .andExpect(jsonPath("$.data.completedReservations").value(1))
                .andExpect(jsonPath("$.data.publishedPosts").value(1))
                .andExpect(jsonPath("$.data.stores[0].reservationSlotMinutes").value(30)).andReturn());
        assertThat(details.toString()).doesNotContain(code, email, "private-title", "private-address", "010-1234-5678",
                "storeId", "private-reservation-note", "private-post-body", "reservationCode");
        assertThat(jdbc.queryForObject("SELECT member_id FROM reservation WHERE reservation_id=?", Long.class, reservation.getId())).isEqualTo(old.getId());
        assertThat(stores.findByOwnerId(replacement.getId())).isEmpty();
    }

    @Test void aNewBlockerRollsBackTheSnapshotAndLateRequestsGetAReviewWindow() throws Exception {
        Member old = member(email(), Role.BUSINESS);
        var original = auth(old, false);
        String code = prepare(original);
        Store blocker = stores.saveAndFlush(store(old, false));
        browser.perform(send(MEMBER + "/complete", Map.of("value", code), original)).andExpect(status().isConflict());
        assertThat(members.findByIdAndDeletedAtIsNull(old.getId())).isPresent();
        blocker.softDelete();
        stores.saveAndFlush(blocker);
        complete(original, code);
        var actualDeadline = LocalDateTime.now(Clock.systemUTC()).plusMinutes(2);
        jdbc.update("UPDATE withdrawal_recovery SET expires_at=? WHERE code_digest=?", actualDeadline, digest(code));
        var applicant = auth(member(email(), Role.USER), false);
        var request = data(browser.perform(send(REQUESTS, Map.of("value", code), applicant))
                .andExpect(status().isOk()).andReturn());
        String id = request.get("id").asText();
        assertThat(Instant.parse(request.get("expiresAt").asText())).isAfter(Instant.now().plusSeconds(6 * 86400L));
        var admin = auth(member(email(), Role.ADMIN), true);
        browser.perform(send(ADMIN + "/" + id + "/decision", Map.of("decision", "REJECT"), admin))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.status").value("REJECTED"));
        assertThat(jdbc.queryForObject("SELECT snapshot_json FROM withdrawal_recovery WHERE id=?", String.class, id)).isNull();
        jdbc.update("UPDATE withdrawal_recovery SET expires_at=? WHERE id=?", LocalDateTime.now(Clock.systemUTC()).minusSeconds(1), id);
        browser.perform(read(REQUESTS, applicant)).andExpect(status().isOk()).andExpect(jsonPath("$.data").isEmpty());
        service.purgeExpired();
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM withdrawal_recovery WHERE id=?", Long.class, id)).isZero();
    }

    @Test void withdrawalWithoutRecoveryStillUsesFreshProofWithoutKeepingACopy() throws Exception {
        Member old = member(email(), Role.USER);
        Cookie original = auth(old, false);
        Cookie proof = confirm(original);
        browser.perform(delete("/api/member/delete").servletPath("/api/member/delete").cookie(original, proof)
                .header("Sec-Fetch-Site", "same-origin")).andExpect(status().isOk());
        assertThat(members.findByIdAndDeletedAtIsNull(old.getId())).isEmpty();
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM withdrawal_recovery WHERE preparing_member_id=?", Long.class, old.getId())).isZero();
    }

    private Cookie confirm(Cookie auth) throws Exception {
        var response = browser.perform(send(PROOF, Map.of("action", "WITHDRAW", "password", PASSWORD), auth))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.verified").value(true)).andReturn().getResponse();
        return response.getCookie("mfa_ticket");
    }

    private String prepare(Cookie auth) throws Exception {
        Cookie proof = confirm(auth);
        return data(browser.perform(send(MEMBER + "/prepare", Map.of(), auth).cookie(proof))
                .andExpect(status().isOk()).andExpect(header().string("Cache-Control", "no-store")).andReturn()).get("code").asText();
    }

    private void complete(Cookie auth, String code) throws Exception {
        browser.perform(send(MEMBER + "/complete", Map.of("value", code), auth))
                .andExpect(status().isOk()).andExpect(cookie().maxAge("access_token", 0));
    }

    private Member member(String email, Role role) {
        return members.saveAndFlush(Member.builder().name("복구 검증 회원").email(email).password(passwords.encode(PASSWORD))
                .provider(AuthProvider.LOCAL).role(role).termsAgreed(true).build());
    }

    private Cookie auth(Member member, boolean strong) {
        var session = strong ? tokens.issueVerifiedSession(member, null, "PASSKEY", false) : tokens.issueSession(member, null, false);
        return new Cookie("access_token", session.accessToken());
    }

    private static Store store(Member owner, boolean closed) {
        Store store = Store.builder().owner(owner).name("private-title").address("private-address").phone("010-1234-5678")
                .serviceDomain(ServiceDomain.SPORTS).openTime(LocalTime.of(9, 0)).closeTime(LocalTime.of(18, 0)).reservationSlotMinutes(30).build();
        if (closed) store.softDelete();
        return store;
    }

    private MockHttpServletRequestBuilder send(String path, Object body, Cookie auth) throws Exception {
        return post(path).servletPath(path).header("Sec-Fetch-Site", "same-origin")
                .header("X-Reserve-Member-Id", tokens.getUserId(auth.getValue())).cookie(auth)
                .contentType(MediaType.APPLICATION_JSON).content(mapper.writeValueAsBytes(body));
    }

    private static MockHttpServletRequestBuilder read(String path, Cookie auth) {
        return get(path).servletPath(path).cookie(auth).header("Sec-Fetch-Site", "same-origin");
    }

    private JsonNode data(MvcResult result) throws Exception {
        return mapper.readTree(result.getResponse().getContentAsString()).get("data");
    }

    private static String email() { return "recovery-fixture-" + UUID.randomUUID() + "@example.test"; }
    private static String digest(String code) { return kr.it.reserve.member.mfa.MfaCrypto.digest("reserve:withdrawal-recovery:" + code); }
}
