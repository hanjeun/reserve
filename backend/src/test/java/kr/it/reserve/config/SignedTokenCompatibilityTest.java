package kr.it.reserve.config;

import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.security.Keys;
import kr.it.reserve.config.jwt.TokenProvider;
import kr.it.reserve.config.jwt.entity.RefreshToken;
import kr.it.reserve.global.error.ReservationException;
import kr.it.reserve.member.entity.AuthProvider;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.member.entity.Role;
import kr.it.reserve.reservation.util.QrCheckinTokenProvider;
import kr.it.reserve.waiting.util.WaitingQrTokenProvider;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.test.util.ReflectionTestUtils;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.Date;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** 이전 서버와 새 서버가 서로 발급한 합성 세션과 QR을 읽을 수 있어야 한다. */
class SignedTokenCompatibilityTest {
    @ParameterizedTest
    @ValueSource(strings = {"legacy", "session", "remember", "oauth"})
    void existingSessionsAndStoredRefreshHashesSurviveTheChange(String mode) {
        Member member = Member.builder().id(7L).name("호환 시험").email("compat@example.test").role(Role.USER)
                .provider(AuthProvider.LOCAL).password("synthetic").build();
        var fixture = new JwtSessionFixture(member);
        String material = UUID.randomUUID().toString().repeat(2);
        fixture.properties.setSecretKey(material);
        if (!mode.equals("legacy")) {
            material = UUID.randomUUID().toString().repeat(2);
            fixture.properties.setSigningKeys(Map.of("rotated", material));
            fixture.properties.setActiveKeyId("rotated");
        }
        fixture.tokens.init();
        LocalDateTime login = null;
        if (mode.equals("oauth")) {
            member.setProvider(AuthProvider.GOOGLE);
            member.setProviderId("synthetic-oauth");
            login = LocalDateTime.ofInstant(fixture.startedAt.minusMillis(123), ZoneOffset.UTC);
        }
        Boolean persistent = mode.equals("legacy") ? null : Boolean.valueOf(!mode.equals("session"));
        var issued = persistent == null ? fixture.issue(login) : fixture.tokens.issueSession(member, login, persistent);
        RefreshToken row = fixture.list().getFirst();
        String previous = legacyToken(fixture, row, material, persistent, true);
        // 원문과 서명은 실패 메시지에 남기지 않는다.
        assertThat(previous.equals(issued.refreshToken())).isTrue();
        assertThat(row.isCurrentToken(previous)).isTrue();
        assertThat(fixture.tokens.currentSessionTokens(row, persistent).refreshToken().equals(previous)).isTrue();
        assertThat(fixture.tokens.inspectRefreshToken(previous).state()).isEqualTo(TokenProvider.RefreshTokenState.VALID);
        assertThat(fixture.tokens.verifyAuthentication(legacyToken(fixture, row, material, persistent, false)).member())
                .isSameAs(member);
        assertThat(fixture.claims(issued.accessToken()).get("purpose")).isEqualTo("ACCESS");
        var rotated = fixture.tokens.rotateSession(row, persistent);
        assertThat(legacyToken(fixture, row, material, persistent, true).equals(rotated.refreshToken())).isTrue();
        assertThat(fixture.claims(rotated.refreshToken()).getId()).isEqualTo(row.getRefreshJti());
        fixture.setNow(row.getExpiresAt().toInstant(ZoneOffset.UTC).plusSeconds(1));
        assertThat(fixture.tokens.inspectRefreshToken(previous).state()).isEqualTo(TokenProvider.RefreshTokenState.EXPIRED);
    }

    private String legacyToken(JwtSessionFixture fixture, RefreshToken row, String material,
                               Boolean persistent, boolean refresh) {
        var properties = fixture.properties;
        var builder = Jwts.builder().header().type("JWT").and();
        if (row.getSigningKeyId() != null) builder.header().keyId(row.getSigningKeyId()).and();
        builder.id(refresh ? row.getRefreshJti() : UUID.randomUUID().toString()).issuer(properties.getIssuer())
                .audience().add(refresh ? properties.getRefreshAudience() : properties.getAccessAudience()).and()
                .issuedAt(Date.from(row.getIssuedAt().toInstant(ZoneOffset.UTC)))
                .expiration(Date.from(refresh ? row.getExpiresAt().toInstant(ZoneOffset.UTC) : fixture.startedAt.plusSeconds(120)))
                .subject(row.getMemberId().toString()).claim("id", row.getMemberId())
                .claim("authVersion", row.getAuthVersion()).claim("login_method", row.getLoginMethod())
                .claim("oauth_auth_at", row.getOauthAuthenticatedAt() == null ? null
                        : row.getOauthAuthenticatedAt().toInstant(ZoneOffset.UTC).toEpochMilli())
                .claim("purpose", refresh ? "REFRESH" : "ACCESS").claim("sid", row.getSessionId())
                .claim("session_exp", row.getAbsoluteExpiresAt().toEpochSecond(ZoneOffset.UTC));
        if (refresh) builder.claim("rgen", row.getRotationVersion());
        if (persistent != null) builder.claim("persistent_login", persistent);
        return builder.signWith(Keys.hmacShaKeyFor(material.getBytes(StandardCharsets.UTF_8)), Jwts.SIG.HS512).compact();
    }

    @ParameterizedTest
    @ValueSource(ints = {32, 48, 64})
    void legacyAndCompactReservationQrAreCompatible(int size) {
        var provider = new QrCheckinTokenProvider(JwtSessionFixture.properties());
        String material = UUID.randomUUID().toString().repeat(2).substring(0, size);
        ReflectionTestUtils.setField(provider, "qrTokenSecret", material);
        provider.init();
        var key = Keys.hmacShaKeyFor(material.getBytes(StandardCharsets.UTF_8));
        var expires = Date.from(Instant.now().plusSeconds(90));
        String legacy = Jwts.builder().claim("reservationId", 53L).claim("purpose", "qr-checkin")
                .expiration(expires).signWith(key).compact();
        String compact = Jwts.builder().expiration(expires).claim("r", 53L).claim("p", "q")
                .signWith(key, Jwts.SIG.HS256).compact();
        assertThat(provider.parseReservationId(legacy)).isEqualTo(53L);
        assertThat(provider.parseReservationId(compact)).isEqualTo(53L);
        String issued = provider.generateToken(53L, LocalDate.now(ZoneOffset.UTC).plusDays(1));
        assertThat(Jwts.parser().verifyWith(key).build().parseSignedClaims(issued).getPayload().get("r", Long.class))
                .isEqualTo(53L);
        String expired = Jwts.builder().expiration(Date.from(Instant.now().minusSeconds(2))).claim("r", 53L)
                .claim("p", "q").signWith(key, Jwts.SIG.HS256).compact();
        assertThatThrownBy(() -> provider.parseReservationId(expired)).isInstanceOf(ReservationException.class)
                .hasMessageContaining("만료");
    }

    @Test void waitingQrKeepsThePurposeAndFormatInBothDirections() throws Exception {
        var properties = JwtSessionFixture.properties();
        var now = Instant.now();
        var provider = new WaitingQrTokenProvider(properties, Clock.fixed(now, ZoneOffset.UTC));
        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(properties.getSecretKey().getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
        var key = Keys.hmacShaKeyFor(mac.doFinal("reserve/waiting/v1".getBytes(StandardCharsets.UTF_8)));
        var entry = Jwts.builder().claim("p", "e").claim("w", 12L).issuedAt(Date.from(now))
                .expiration(Date.from(now.plusSeconds(300))).claim("m", 7L).signWith(key).compact();
        assertThat(("rw1.e." + entry).equals(provider.issueEntry(12L, 7L).token())).isTrue();
        assertThat(provider.parseEntry("rw1.e." + entry).memberId()).isEqualTo(7L);
        var join = provider.issueOnsite(11L).token();
        assertThat(join.startsWith("rw1.j.")).isTrue();
        var parsed = Jwts.parser().verifyWith(key).build().parseSignedClaims(join.substring("rw1.j.".length()));
        assertThat(parsed.getPayload().get("w", Long.class)).isEqualTo(11L);
    }
}
