package kr.it.reserve.config;

import jakarta.servlet.http.Cookie;
import kr.it.reserve.config.controller.AuthApiController;
import kr.it.reserve.config.jwt.JwtProperties;
import kr.it.reserve.config.jwt.TokenProvider;
import kr.it.reserve.config.service.RefreshRejectedException;
import kr.it.reserve.config.service.TokenService;
import kr.it.reserve.config.util.CookieUtil;
import kr.it.reserve.config.util.SecurityUtil;
import kr.it.reserve.global.error.GlobalExceptionHandler;
import kr.it.reserve.global.ratelimit.RateLimiter;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.member.mfa.MfaProperties;
import kr.it.reserve.member.service.MemberService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.http.HttpHeaders;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.time.Duration;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.nullValue;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@ExtendWith(MockitoExtension.class)
class AuthRefreshCookieContractTest {

    @Mock private MemberService memberService;
    @Mock private TokenProvider tokenProvider;
    @Mock private PasswordEncoder passwordEncoder;
    @Mock private TokenService tokenService;
    @Mock private RateLimiter rateLimiter;

    private MockMvc mockMvc;
    private final MfaProperties mfaProperties = new MfaProperties();

    @BeforeEach
    void setUp() {
        JwtProperties properties = new JwtProperties();
        JwtProperties.TokenConfig access = new JwtProperties.TokenConfig();
        access.setExpirationMinutes(30);
        properties.setAccessToken(access);
        properties.getRefreshToken().setExpirationDays(14);

        AuthApiController controller = new AuthApiController(
                memberService, tokenProvider, passwordEncoder, properties, tokenService, rateLimiter, new CookieUtil("prod"));
        org.springframework.test.util.ReflectionTestUtils.setField(controller, "mfaProperties", mfaProperties);
        mockMvc = MockMvcBuilders.standaloneSetup(controller)
                .setCustomArgumentResolvers(new org.springframework.security.web.method.annotation.AuthenticationPrincipalArgumentResolver())
                .setControllerAdvice(new GlobalExceptionHandler())
                .build();
    }

    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(strings = {"OAUTH", "PASSKEY"})
    void acceptedRememberChoiceOnlyReturnsCredentialsInSecurePersistentCookies(String method) throws Exception {
        var member = Member.builder().id(1L).termsAgreed(true).build();
        var auth = new UsernamePasswordAuthenticationToken(member, null, List.of());
        auth.setDetails(new SecurityUtil.OAuthAuthenticationDetails(null, method, "fixture-sid", false));
        SecurityContextHolder.getContext().setAuthentication(auth);
        try {
            when(tokenService.rememberLogin("synthetic-browser", member, "fixture-sid", "fixture-choice"))
                    .thenReturn(new TokenService.RefreshResult("synthetic-access", "synthetic-remembered", Duration.ofDays(30), true));
            var response = mockMvc.perform(post("/api/auth/remember-login").cookie(new Cookie("refresh_token", "synthetic-browser"))
                            .contentType("application/json").content("{\"reference\":\"fixture-choice\"}"))
                    .andExpect(status().isOk()).andReturn().getResponse();
            assertThat(response.getHeaders(HttpHeaders.SET_COOKIE)).anySatisfy(value -> assertThat(value)
                    .startsWith("refresh_token=synthetic-remembered;").contains("Max-Age=2592000", "Secure", "HttpOnly", "SameSite=Lax"));
            assertThat(response.getContentAsString()).doesNotContain("synthetic-access", "synthetic-remembered");
        } finally { SecurityContextHolder.clearContext(); }
    }

    @Test
    void anonymousSessionProbeDoesNotAttemptRefreshOrIssueCookies() throws Exception {
        var response = mockMvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get("/api/auth/session"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.member").doesNotExist())
                .andExpect(jsonPath("$.data.refreshPossible").value(false)).andReturn().getResponse();
        assertThat(response.getHeader("Cache-Control")).isEqualTo("no-store");
        assertThat(response.getHeaders("Set-Cookie")).isEmpty();
        org.mockito.Mockito.verifyNoInteractions(tokenProvider, tokenService);
    }
    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.EnumSource(value = TokenProvider.RefreshTokenState.class)
    void sessionRefreshHintRequiresAValidSignedRefreshToken(TokenProvider.RefreshTokenState state) throws Exception {
        when(tokenProvider.inspectRefreshToken("synthetic-refresh")).thenReturn(new TokenProvider.RefreshTokenInspection(state, 1L, 0));
        var response = mockMvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get("/api/auth/session")
                        .cookie(new Cookie("refresh_token", "synthetic-refresh")))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.refreshPossible").value(state == TokenProvider.RefreshTokenState.VALID))
                .andReturn().getResponse();
        assertThat(response.getContentAsString()).doesNotContain("synthetic-refresh");
        assertThat(response.getHeaders("Set-Cookie")).isEmpty();
        org.mockito.Mockito.verifyNoInteractions(tokenService);
    }

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void publicLoginPolicyReturnsConfiguredDurationsAndPasskeyAvailabilityWithoutIssuingCookies(boolean enabled) throws Exception {
        mfaProperties.setEnabled(enabled);
        var response = mockMvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get("/api/auth/login-policy"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.idleSeconds").value(2592000))
                .andExpect(jsonPath("$.data.absoluteSeconds").value(7776000))
                .andExpect(jsonPath("$.data.browserIdleSeconds").value(3600))
                .andExpect(jsonPath("$.data.passkeyLoginEnabled").value(enabled)).andReturn().getResponse();
        assertThat(response.getHeader("Cache-Control")).isEqualTo("no-store");
        assertThat(response.getHeaders("Set-Cookie")).isEmpty();
        org.mockito.Mockito.verifyNoInteractions(memberService, tokenProvider, passwordEncoder, tokenService, rateLimiter);
    }

    @Test
    void loginIssuesBothSecureCookiesWithoutReturningTokenValues() throws Exception {
        var member = kr.it.reserve.member.entity.Member.builder().id(7L).name("시험 회원")
                .email("member@example.test").password("stored-test-hash")
                .role(kr.it.reserve.member.entity.Role.USER).build();
        when(rateLimiter.tryConsume(org.mockito.ArgumentMatchers.anyString(),
                org.mockito.ArgumentMatchers.eq(RateLimiter.Policy.LOGIN))).thenReturn(true);
        when(rateLimiter.tryConsume("member@example.test", RateLimiter.Policy.LOGIN_ACCOUNT)).thenReturn(true);
        when(memberService.findByEmailOrNull("member@example.test")).thenReturn(member);
        when(passwordEncoder.matches("test-password", "stored-test-hash")).thenReturn(true);
        when(tokenProvider.issueSession(member, null, true)).thenReturn(
                new TokenProvider.IssuedSession("login-access", "login-refresh", Duration.ofDays(30)));
        var response = mockMvc.perform(post("/api/auth/login").contentType("application/json")
                        .content("{\"email\":\"member@example.test\",\"password\":\"test-password\",\"rememberMe\":true}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.id").value(7))
                .andReturn().getResponse();
        assertThat(response.getContentAsString()).doesNotContain("login-access", "login-refresh");
        assertThat(response.getHeaders(HttpHeaders.SET_COOKIE)).hasSize(5)
                .anySatisfy(cookie -> assertThat(cookie).startsWith("mfa_ticket=;").contains("Max-Age=0", "Secure", "HttpOnly"))
                .anySatisfy(cookie -> assertThat(cookie).startsWith("access_token=login-access;")
                        .contains("Max-Age=1800", "Secure", "HttpOnly", "SameSite=Lax"))
                .anySatisfy(cookie -> assertThat(cookie).startsWith("refresh_token=login-refresh;")
                        .contains("Max-Age=2592000", "Secure", "HttpOnly", "SameSite=Lax"));
    }

    @Test
    void uncheckedLoginUsesSessionCookiesAndDoesNotReturnCredentials() throws Exception {
        var member = kr.it.reserve.member.entity.Member.builder().id(7L).name("시험 회원")
                .email("member@example.test").password("stored-test-hash")
                .role(kr.it.reserve.member.entity.Role.USER).build();
        when(rateLimiter.tryConsume(org.mockito.ArgumentMatchers.anyString(), org.mockito.ArgumentMatchers.any())).thenReturn(true);
        when(memberService.findByEmailOrNull("member@example.test")).thenReturn(member);
        when(passwordEncoder.matches("test-password", "stored-test-hash")).thenReturn(true);
        when(tokenProvider.issueSession(member, null, false)).thenReturn(
                new TokenProvider.IssuedSession("login-access", "login-refresh", Duration.ofDays(14), false));
        var response = mockMvc.perform(post("/api/auth/login").contentType("application/json")
                        .content("{\"email\":\"member@example.test\",\"password\":\"test-password\",\"rememberMe\":false}"))
                .andExpect(status().isOk()).andReturn().getResponse();
        assertThat(response.getContentAsString()).doesNotContain("login-access", "login-refresh");
        var credentials = response.getHeaders(HttpHeaders.SET_COOKIE).stream()
                .filter(value -> value.startsWith("access_token=login-access;") || value.startsWith("refresh_token=login-refresh;")).toList();
        assertThat(credentials).hasSize(3).allSatisfy(value ->
                assertThat(value).contains("Secure", "HttpOnly", "SameSite=Lax").doesNotContain("Max-Age=", "Expires="));
    }

    @Test
    void uncheckedRefreshDoesNotMakeASessionCookiePersistent() throws Exception {
        when(tokenService.refresh("refresh-value")).thenReturn(
                new TokenService.RefreshResult("new-access", "new-refresh", Duration.ofDays(14), false));
        var response = mockMvc.perform(post("/api/auth/refresh").cookie(new Cookie("refresh_token", "refresh-value")))
                .andExpect(status().isOk()).andReturn().getResponse();
        assertThat(response.getHeaders(HttpHeaders.SET_COOKIE).stream().filter(value ->
                value.startsWith("access_token=new-access;") || value.startsWith("refresh_token=new-refresh;")).toList())
                .hasSize(3).allSatisfy(value -> assertThat(value).doesNotContain("Max-Age=", "Expires=").contains("HttpOnly", "Secure"));
        assertThat(response.getContentAsString()).doesNotContain("new-access", "new-refresh");
    }

    @Test
    void refreshRotatesBothHttpOnlyCookiesAndReturnsNoTokenJson() throws Exception {
        when(tokenService.refresh("refresh-value")).thenReturn(
                new TokenService.RefreshResult("new-access-value", "new-refresh-value", Duration.ofDays(14)));

        var result = mockMvc.perform(post("/api/auth/refresh")
                        .cookie(new Cookie("refresh_token", "refresh-value")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.success").value(true))
                .andExpect(jsonPath("$.data").value(nullValue()))
                .andReturn();
        String body = result.getResponse().getContentAsString();
        List<String> setCookies = result.getResponse().getHeaders(HttpHeaders.SET_COOKIE);

        assertThat(body).doesNotContain("new-access-value", "new-refresh-value", "accessToken", "refreshToken");
        assertThat(setCookies).hasSize(4)
                .anySatisfy(cookie -> assertThat(cookie)
                        .startsWith("access_token=new-access-value;")
                        .contains("Path=/", "Max-Age=1800", "HttpOnly", "Secure", "SameSite=Lax"))
                // refresh 쿠키도 매번 다시 심어야 브라우저 쪽 만료(Max-Age)가 사용 시점부터 다시 14일이 된다.
                .anySatisfy(cookie -> assertThat(cookie)
                        .startsWith("refresh_token=new-refresh-value;")
                        .contains("Path=/api/auth;", "Max-Age=1209600", "HttpOnly", "Secure", "SameSite=Lax"));
        verify(tokenService).refresh("refresh-value");
    }

    @Test
    void refreshWithoutCookieIs401AndNeverTouchesTheTokenStore() throws Exception {
        when(tokenService.rejectMissingCookie()).thenReturn(new RefreshRejectedException(
                RefreshRejectedException.Reason.MISSING_COOKIE, "로그인이 만료됐어요. 다시 로그인해주세요."));

        var result = mockMvc.perform(post("/api/auth/refresh"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.success").value(false))
                .andReturn();

        assertThat(result.getResponse().getHeaders(HttpHeaders.SET_COOKIE)).hasSize(4)
                .allSatisfy(cookie -> assertThat(cookie).contains("Max-Age=0"));
        verify(tokenService, never()).refresh(anyString());
    }

    @Test
    void rejectedRefreshDeletesBothNarrowCookiesAndTheLegacyCookie() throws Exception {
        when(tokenService.refresh("stale-value")).thenThrow(new RefreshRejectedException(
                RefreshRejectedException.Reason.REUSED_TOKEN, "로그인이 만료됐어요. 다시 로그인해주세요."));

        var result = mockMvc.perform(post("/api/auth/refresh")
                        .cookie(new Cookie("refresh_token", "stale-value")))
                .andExpect(status().isUnauthorized())
                .andReturn();

        // 응답 문구는 사유와 무관하게 하나다(사유는 서버 로그에만).
        assertThat(result.getResponse().getContentAsString()).doesNotContain("REUSED", "stale-value");
        assertThat(result.getResponse().getHeaders(HttpHeaders.SET_COOKIE)).hasSize(4)
                .allSatisfy(cookie -> assertThat(cookie).contains("Max-Age=0"));
    }

    @Test
    void logoutRevokesThePresentedDeviceAndClearsBothCookies() throws Exception {
        var result = mockMvc.perform(post("/api/auth/logout")
                        .cookie(new Cookie("refresh_token", "refresh-value")))
                .andExpect(status().isOk())
                .andReturn();

        verify(tokenService).revoke("refresh-value");
        assertThat(result.getResponse().getHeaders(HttpHeaders.SET_COOKIE))
                .anySatisfy(cookie -> assertThat(cookie).startsWith("access_token=;").contains("Max-Age=0"))
                .anySatisfy(cookie -> assertThat(cookie).startsWith("refresh_token=;").contains("Max-Age=0"));
    }
}
