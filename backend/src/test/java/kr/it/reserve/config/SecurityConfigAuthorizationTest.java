package kr.it.reserve.config;

import kr.it.reserve.member.entity.Member;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.test.web.servlet.MockMvc;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** 공개 경로와 보호 경로의 무인증 응답을 실제 SecurityConfig에 고정한다. */
@SpringBootTest
@AutoConfigureMockMvc
class SecurityConfigAuthorizationTest {

    @org.springframework.test.context.bean.override.mockito.MockitoBean
    kr.it.reserve.email.service.EmailService email;

    @Autowired
    private MockMvc mockMvc;

    @Test
    void publicAddressProviderStillRequiresLoginAndCookieOriginProof() throws Exception {
        var member = UsernamePasswordAuthenticationToken.authenticated(Member.builder().id(42L).build(), null, List.of());
        for (String prefix : new String[]{"/api", "/api/v1"}) {
            String endpoint = prefix + "/address/store-search";
            mockMvc.perform(post(endpoint).contentType("application/json").content("{\"query\":\"검증로\"}"))
                    .andExpect(status().isUnauthorized());
            mockMvc.perform(post(endpoint).contentType("application/json").content("{\"query\":\"검증로\"}")
                            .cookie(new jakarta.servlet.http.Cookie("access_token", "invalid-test-token")))
                    .andExpect(status().isForbidden());
            mockMvc.perform(post(endpoint).with(authentication(member)).contentType("application/json")
                            .content("{\"query\":\"가\"}"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.success").value(true))
                    .andExpect(jsonPath("$.data").isEmpty());
        }
    }

    @Test
    void environmentEmailProofRequiresItsTicketAndTheExistingCsrfBoundary() throws Exception {
        for (String prefix : new String[]{"/api", "/api/v1"}) {
            mockMvc.perform(post(prefix + "/auth/mfa/email/send")).andExpect(status().isUnauthorized());
            mockMvc.perform(post(prefix + "/auth/mfa/email/send")
                    .cookie(new jakarta.servlet.http.Cookie("mfa_ticket", "synthetic-invalid-ticket"))).andExpect(status().isForbidden());
        }
    }

    @Test
    void reusedOAuthStartUsesTheSameSafeFailureNoticeWithoutDiscardingTheExistingSession() throws Exception {
        var session = new org.springframework.mock.web.MockHttpSession();
        session.setAttribute("existing-session-marker", "keep");
        var response = mockMvc.perform(get("/oauth2/authorization/google").session(session)
                        .param("account_link", "reused-ui-proof"))
                .andExpect(status().is3xxRedirection()).andReturn().getResponse();
        org.assertj.core.api.Assertions.assertThat(response.getRedirectedUrl()).contains("/login?error=oauth2")
                .doesNotContain("reused-ui-proof");
        org.assertj.core.api.Assertions.assertThat(session.getAttribute("existing-session-marker")).isEqualTo("keep");
    }

    @Test
    void verifiedOAuthRestrictionCanOnlyBeReadOnceByTheCallbackBrowser() throws Exception {
        var callback = new org.springframework.mock.web.MockHttpServletRequest();
        String location = kr.it.reserve.config.oauth2.OAuthLoginOutcome.redirect(callback,
                "https://app.reserve.it.kr", new kr.it.reserve.config.oauth2.OAuthLoginOutcome.View("account_restricted", "BANNED", null));
        var session = (org.springframework.mock.web.MockHttpSession) callback.getSession(false);
        String reference = org.springframework.web.util.UriComponentsBuilder.fromUriString(location).build().getQueryParams().getFirst("result");
        String body = "{\"reference\":\"" + reference + "\"}";
        String path = "/api/v1/auth/oauth-outcome";
        var json = org.springframework.http.MediaType.APPLICATION_JSON;

        mockMvc.perform(post(path).contentType(json).content(body)).andExpect(status().isOk())
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath("$.data").isEmpty());
        mockMvc.perform(post(path).session(session).header("Origin", "https://untrusted.example.test").contentType(json).content(body))
                .andExpect(status().isForbidden());
        mockMvc.perform(post(path).session(session).contentType(json).content(body)).andExpect(status().isOk())
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.header().string("Cache-Control", "no-store"))
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath("$.data.status").value("BANNED"));
        mockMvc.perform(post(path).session(session).contentType(json).content(body)).andExpect(status().isOk())
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath("$.data").isEmpty());
    }

    @Test
    void neutralSessionReadIsPublicWhilePersonalDetailsAndWritesStayProtected() throws Exception {
        for (String prefix : new String[]{"/api", "/api/v1"}) {
            mockMvc.perform(get(prefix + "/auth/session")).andExpect(status().isOk())
                    .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath("$.data.refreshPossible").value(false));
            mockMvc.perform(post(prefix + "/auth/session")).andExpect(status().isUnauthorized());
            mockMvc.perform(get(prefix + "/member/me")).andExpect(status().isUnauthorized());
        }
    }

    @Test
    void onlyReadOnlyLoginPolicyIsPublicIncludingVersionedAliases() throws Exception {
        for (String prefix : new String[]{"/api", "/api/v1"}) {
            mockMvc.perform(get(prefix + "/auth/login-policy"))
                    .andExpect(status().isOk())
                    .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath("$.data.idleSeconds").isNumber());
            mockMvc.perform(post(prefix + "/auth/login-policy")).andExpect(status().isUnauthorized());
        }
    }

    @Test
    void guestsMayReadReviewCommentsWithoutGainingWriteAccess() throws Exception {
        for (String prefix : new String[]{"/api", "/api/v1"}) {
            String path = prefix + "/reviews/0";
            mockMvc.perform(get(path + "/comments")).andExpect(status().isNotFound());
            mockMvc.perform(post(path + "/comments")).andExpect(status().isUnauthorized());
            mockMvc.perform(delete(path + "/comments/1")).andExpect(status().isUnauthorized());
            mockMvc.perform(put(path + "/like")).andExpect(status().isUnauthorized());
        }
    }

    @Test
    void globalReservationReadRejectsNonAdminRolesIncludingAliases() throws Exception {
        for (String prefix : new String[]{"/api", "/api/v1"}) {
            mockMvc.perform(get(prefix + "/reservations/admin/page")).andExpect(status().isUnauthorized());
            for (String role : new String[]{"USER", "BUSINESS"}) {
                mockMvc.perform(get(prefix + "/reservations/admin/page")
                        .with(org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user("fixture").roles(role)))
                        .andExpect(status().isForbidden());
            }
        }
    }

    @Test
    void authenticatedCookieWithoutBrowserOriginProofIsForbidden() throws Exception {
        mockMvc.perform(post("/api/chat/support/open")
                        .cookie(new jakarta.servlet.http.Cookie("access_token", "invalid-test-token")))
                .andExpect(status().isForbidden());
    }

    @Test
    void mfaCookieWithoutOriginProofCannotReachPublicAuthenticationActions() throws Exception {
        for (String prefix : new String[]{"/api", "/api/v1"}) {
            mockMvc.perform(post(prefix + "/auth/mfa/cancel")
                            .cookie(new jakarta.servlet.http.Cookie("mfa_ticket", "synthetic-invalid-ticket")))
                    .andExpect(status().isForbidden());
            mockMvc.perform(post(prefix + "/auth/mfa/cancel")
                            .header("Referer", "https://reserve.it.kr/login")
                            .cookie(new jakarta.servlet.http.Cookie("mfa_ticket", "synthetic-invalid-ticket")))
                    .andExpect(status().isOk());
        }
    }

    @Test
    void foreignRefererCannotUseAuthenticationCookie() throws Exception {
        mockMvc.perform(post("/api/chat/support/open")
                        .header("Referer", "https://reserve.it.kr.attacker.test/")
                        .cookie(new jakarta.servlet.http.Cookie("access_token", "invalid-test-token")))
                .andExpect(status().isForbidden());
    }

    @Test
    void trustedRefererReachesAuthenticationWithoutCsrfToken() throws Exception {
        mockMvc.perform(post("/api/chat/support/open")
                        .header("Referer", "https://reserve.it.kr/stores")
                        .cookie(new jakarta.servlet.http.Cookie("access_token", "invalid-test-token")))
                .andExpect(status().isUnauthorized());
    }

    // 공개 API — 비로그인 상태에서도 401이 아니어야 함 (200/404 등은 데이터 유무에 따라 달라질 수 있어 허용) ──

    @Test
    void feedInteractionReadsStayPublicButPersonalWritesAndModerationStayAuthenticated() throws Exception {
        for (String prefix : new String[]{"/api", "/api/v1"}) {
            for (String path : new String[]{"/feed/interactions/config", "/feed/likes/POST/1", "/feed/likes/NEWS/1", "/feed/likes/COMMENT/1", "/feed/posts/1/comments", "/feed/comments/1", "/feed/comments/1/replies"}) {
                mockMvc.perform(get(prefix + path)).andExpect(result -> {
                    assertNotEquals(401, result.getResponse().getStatus());
                    assertNotEquals(403, result.getResponse().getStatus());
                });
            }
            for (String path : new String[]{"/feed/me/likes", "/feed/notifications", "/feed/notifications/count", "/admin/feed/comment-reports", "/admin/feed/comments/1",
                    "/admin/feed/comment-reports/1/images/1", "/admin/feed/comments/1/images/1"}) {
                mockMvc.perform(get(prefix + path)).andExpect(status().isUnauthorized());
            }
            mockMvc.perform(put(prefix + "/feed/likes/POST/1").contentType("application/json").content("{\"liked\":true}")).andExpect(status().isUnauthorized());
            mockMvc.perform(put(prefix + "/feed/likes/COMMENT/1").contentType("application/json").content("{\"liked\":true}")).andExpect(status().isUnauthorized());
            mockMvc.perform(put(prefix + "/feed/notifications/1/read")).andExpect(status().isUnauthorized());
            mockMvc.perform(put(prefix + "/feed/notifications/read-all")).andExpect(status().isUnauthorized());
            mockMvc.perform(post(prefix + "/feed/posts/1/comments").contentType("application/json").content("{\"content\":\"hello\"}")).andExpect(status().isUnauthorized());
            mockMvc.perform(delete(prefix + "/feed/comments/1")).andExpect(status().isUnauthorized());
        }
    }

    @Test
    void publicStoreListIsAccessibleWithoutAuth() throws Exception {
        mockMvc.perform(get("/api/stores"))
                .andExpect(result -> assertNotEquals(401, result.getResponse().getStatus()));
    }

    @Test
    void distanceReadUsesOnlyTheJsonBodyAndKeepsCookieOriginProtection() throws Exception {
        for (String prefix : new String[]{"/api", "/api/v1"}) {
            String endpoint = prefix + "/stores/distance";
            String body = "{\"lat\":1.125,\"lng\":2.25,\"page\":0,\"size\":12}";
            mockMvc.perform(post(endpoint).contentType("application/json").content(body))
                    .andExpect(status().isOk())
                    .andExpect(header().string("Cache-Control", "no-store"))
                    .andExpect(jsonPath("$.data.content").isArray())
                    .andExpect(jsonPath("$.data.lat").doesNotExist())
                    .andExpect(jsonPath("$.data.lng").doesNotExist());
            mockMvc.perform(post(endpoint).contentType("application/json").content(body)
                            .cookie(new jakarta.servlet.http.Cookie("access_token", "invalid-test-token")))
                    .andExpect(status().isForbidden());
            mockMvc.perform(post(endpoint).contentType("application/json").content(body).queryParam("lat", "1"))
                    .andExpect(status().isBadRequest());
            for (String invalid : List.of("{}", "{\"lat\":1}", "{\"lat\":91,\"lng\":2}", "{\"lat\":1,\"lng\":181}")) {
                mockMvc.perform(post(endpoint).contentType("application/json").content(invalid))
                        .andExpect(status().isBadRequest())
                        .andExpect(header().string("Cache-Control", "no-store"));
            }
            mockMvc.perform(get(prefix + "/stores").queryParam("sort", "distance")
                            .queryParam("lat", "old-tab-value").queryParam("lng", "2"))
                    .andExpect(status().isBadRequest())
                    .andExpect(header().string("Cache-Control", "no-store"))
                    .andExpect(jsonPath("$.message").value("페이지를 새로고침하고 거리순을 다시 선택해주세요."));
            mockMvc.perform(post(prefix + "/stores").contentType("application/json").content(body))
                    .andExpect(status().isUnauthorized());
        }
    }

    @Test
    void feedRegionReadIsPublicAndCannotOpenAnonymousWrites() throws Exception {
        for (String prefix : new String[]{"/api", "/api/v1"}) {
            mockMvc.perform(get(prefix + "/feed/regions")).andExpect(result -> {
                assertNotEquals(401, result.getResponse().getStatus());
                assertNotEquals(403, result.getResponse().getStatus());
            });
            mockMvc.perform(post(prefix + "/feed/regions")).andExpect(status().isUnauthorized());
        }
    }

    @Test
    void benefitMediaHasPublicReadsAndAuthenticatedWritesWithoutOpeningOwnerDetails() throws Exception {
        for (String prefix : new String[]{"/api", "/api/v1"}) {
            for (String path : new String[]{"/store-news/config", "/store-news/media/1"}) {
                mockMvc.perform(get(prefix + path)).andExpect(result -> {
                    assertNotEquals(401, result.getResponse().getStatus());
                    assertNotEquals(403, result.getResponse().getStatus());
                });
            }
            mockMvc.perform(post(prefix + "/store-news/media")).andExpect(status().isUnauthorized());
            mockMvc.perform(get(prefix + "/store-news/1")).andExpect(status().isUnauthorized());
        }
    }

    @Test
    void onlyTheWaitingDirectoryAndPrivacyPolicyArePublicIncludingVersionedAliases() throws Exception {
        for (String prefix : new String[]{"/api", "/api/v1"}) {
            mockMvc.perform(get(prefix + "/waiting/stores")).andExpect(status().isOk());
            mockMvc.perform(get(prefix + "/waiting/retention-policy")).andExpect(status().isOk());
            for (String path : new String[]{"/waiting/my", "/waiting/events", "/waiting/entries/1/qr", "/waiting/stores/1/onsite-qr"}) {
                mockMvc.perform(get(prefix + path)).andExpect(status().isUnauthorized());
            }
            mockMvc.perform(post(prefix + "/waiting/stores/1/entries")).andExpect(status().isUnauthorized());
            mockMvc.perform(post(prefix + "/waiting/entries/1/cancel")).andExpect(status().isUnauthorized());
        }
    }

    @Test
    void invalidPublicAdvertisementTypeIsBadRequestRatherThanServerError() throws Exception {
        mockMvc.perform(get("/api/advertisements/active").param("type", "invalid"))
                .andExpect(status().isBadRequest());
    }

    @Test
    void advertisementImpressionAndClickRemainPublicSuccessfulNoOpsForUnknownIds() throws Exception {
        mockMvc.perform(patch("/api/advertisements/999999/impression"))
                .andExpect(status().isOk());
        mockMvc.perform(patch("/api/advertisements/999999/click"))
                .andExpect(status().isOk());
    }

    @Test
    void publicReservationAvailabilityIsAccessibleWithoutAuth() throws Exception {
        mockMvc.perform(get("/api/reservations/availability")
                        .param("storeId", "1")
                        .param("date", "2026-07-10"))
                .andExpect(result -> assertNotEquals(401, result.getResponse().getStatus()));
    }

    // 필요한 공개 GET만 허용하고 나머지 개인 경로는 보호한다.

    @Test
    void narrowedPublicGetEndpointsStayOpen() throws Exception {
        for (String url : new String[] {
                "/api/stores/regions", "/api/stores/1",
                "/api/reviews/store/1/stats", "/api/reviews/1",
                "/api/notices", "/api/notices/highlights", "/api/notices/1" }) {
            mockMvc.perform(get(url))
                    .andExpect(result -> assertNotEquals(401, result.getResponse().getStatus(), url + " 는 공개여야 한다"));
        }
    }

    @Test
    void personalGetEndpointsUnderFormerlyOpenPrefixesRequireLogin() throws Exception {
        for (String url : new String[] {
                "/api/stores/my", "/api/stores/1/edit", "/api/stores/1/statistics",
                "/api/reviews/my", "/api/reviews/reservation/1", "/api/reviews/can-write/1" }) {
            mockMvc.perform(get(url)).andExpect(status().isUnauthorized());
        }
    }

    @Test
    void chatPhotosAndOpenWritesRequireLoginWhileNoticeViewIsPublic() throws Exception {
        mockMvc.perform(get("/api/chat/retention-policy")).andExpect(status().isOk());
        mockMvc.perform(get("/api/v1/chat/retention-policy")).andExpect(status().isOk());
        mockMvc.perform(get("/api/stores/1/waiting")).andExpect(status().isUnauthorized());
        mockMvc.perform(get("/api/v1/stores/1/waiting")).andExpect(status().isUnauthorized());
        mockMvc.perform(get("/api/chat/images/1")).andExpect(status().isUnauthorized());
        mockMvc.perform(head("/api/chat/images/1")).andExpect(status().isUnauthorized());
        mockMvc.perform(head("/api/chat/files/1")).andExpect(status().isUnauthorized());
        mockMvc.perform(get("/api/admin/chat/reports/1/images/1")).andExpect(status().isUnauthorized());
        mockMvc.perform(post("/api/chat/support/open")).andExpect(status().isUnauthorized());
        mockMvc.perform(post("/api/notices/999999/view")).andExpect(status().isOk());
    }

    @Test
    void missingPublicProfileAndStoresUseTheSameReadBoundaryUnderBothUrls() throws Exception {
        String fixture = "/00000000-0000-4000-8000-000000000077";
        for (String path : new String[]{"/api/profiles", "/api/v1/profiles", "/api/feed/authors"}) {
            mockMvc.perform(get(path + fixture)).andExpect(status().isNotFound());
        }
        mockMvc.perform(get("/api/profiles" + fixture + "/stores")).andExpect(status().isNotFound());
    }

    @Test
    void publicReviewListIsAccessibleWithoutAuth() throws Exception {
        mockMvc.perform(get("/api/reviews/store/1"))
                .andExpect(result -> assertNotEquals(401, result.getResponse().getStatus()));
    }

    @Test
    void publicTourismRegionPhotosAreAccessibleWithoutAuth() throws Exception {
        mockMvc.perform(get("/api/tourism/region-photos").param("regions", "서울"))
                .andExpect(result -> assertNotEquals(401, result.getResponse().getStatus()));
    }

    @Test
    void inquiryCreateIsAccessibleWithoutAuth() throws Exception {
        mockMvc.perform(post("/api/inquiries")
                        .contentType("application/json")
                        .content("{\"category\":\"ETC\",\"title\":\"t\",\"content\":\"c\",\"guestName\":\"g\",\"guestEmail\":\"g@test.com\"}"))
                .andExpect(result -> assertNotEquals(401, result.getResponse().getStatus()));
    }

    @Test
    void inquiryCreateRejectsInvalidGuestEmailBeforePersistingOrSendingEmail() throws Exception {
        mockMvc.perform(post("/api/inquiries")
                        .contentType("application/json")
                        .content("{\"category\":\"ETC\",\"title\":\"t\",\"content\":\"c\",\"guestName\":\"g\",\"guestEmail\":\"not-an-email\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath("$.success").value(false));
    }

    @Test
    void legacyHealthCheckDoesNotExposeHostOrEnvironmentDetails() throws Exception {
        mockMvc.perform(get("/hc"))
                .andExpect(status().isOk())
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath("$.data.status").value("UP"))
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath("$.data.serverName").doesNotExist())
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath("$.data.env").doesNotExist());
        mockMvc.perform(get("/env")).andExpect(status().isUnauthorized());
    }

    @Test
    void emailVerificationOnlyExposesTheExplicitSignupActions() throws Exception {
        mockMvc.perform(post("/api/email/send-code")
                        .contentType("application/json")
                        .content("{}"))
                .andExpect(status().isBadRequest());
        mockMvc.perform(post("/api/email/verify-code")
                        .contentType("application/json")
                        .content("{}"))
                .andExpect(status().isBadRequest());
        mockMvc.perform(get("/api/email/check-verified").param("email", "person@example.test"))
                .andExpect(status().isUnauthorized());
    }

    // 보호된 API는 비로그인 요청에 401을 반환해야 한다.

    @Test
    void myReservationsRequiresAuth() throws Exception {
        mockMvc.perform(get("/api/reservations/my"))
                .andExpect(status().isUnauthorized());
    }

    @Test
    void reservationCreateRequiresAuth() throws Exception {
        mockMvc.perform(post("/api/reservations")
                        .contentType("application/json")
                        .content("{}"))
                .andExpect(status().isUnauthorized());
    }

    @Test
    void qrTokenAndAdvertisementConversionRequireAuth() throws Exception {
        mockMvc.perform(get("/api/reservations/1/qr-token"))
                .andExpect(status().isUnauthorized());
        mockMvc.perform(patch("/api/advertisements/1/conversion")
                        .contentType("application/json")
                        .content("{\"reservationId\":1}"))
                .andExpect(status().isUnauthorized());
    }

    @Test
    void memberMeRequiresAuth() throws Exception {
        mockMvc.perform(get("/api/member/me"))
                .andExpect(status().isUnauthorized());
    }

    @Test
    void passwordChangeRequiresAuth() throws Exception {
        mockMvc.perform(put("/api/member/password")
                        .contentType("application/json")
                        .content("{}"))
                .andExpect(status().isUnauthorized());
    }

    @Test
    void socialTermsAgreementRequiresAuth() throws Exception {
        mockMvc.perform(post("/api/auth/agree-terms")
                        .contentType("application/json")
                        .content("{\"marketingAgreed\":false}"))
                .andExpect(status().isUnauthorized());
    }

    @Test
    void memberHeaderCannotAuthenticateConsentWrites() throws Exception {
        for (String prefix : List.of("/api", "/api/v1")) {
            mockMvc.perform(post(prefix + "/auth/agree-terms").header("X-Reserve-Member-Id", "13")
                            .contentType("application/json").content("{\"termsAgreed\":true,\"marketingAgreed\":true}"))
                    .andExpect(status().isUnauthorized());
            mockMvc.perform(patch(prefix + "/member/me/marketing-consent").header("X-Reserve-Member-Id", "13")
                            .contentType("application/json").content("{\"marketingAgreed\":true}"))
                    .andExpect(status().isUnauthorized());
        }
    }

    @Test
    void unknownLoginUsesAValidDummyHashAndReturnsUnauthorizedInsteadOfServerError() throws Exception {
        mockMvc.perform(post("/api/auth/login")
                        .contentType("application/json")
                        .content("{\"email\":\"missing-account@example.com\",\"password\":\"Unknown123!\"}"))
                .andExpect(status().isUnauthorized());
    }

    @Test
    void signupRejectsAnInvalidPasswordBeforeEnteringTheService() throws Exception {
        mockMvc.perform(post("/api/auth/signup")
                        .contentType("application/json")
                        .content("""
                                {"name":"가입자","email":"new@example.com","password":"letters-only",
                                 "passwordConfirm":"letters-only","termsAgreed":true}
                                """))
                .andExpect(status().isBadRequest());
    }

    @Test
    void paymentStatusRequiresAuth() throws Exception {
        mockMvc.perform(get("/api/payment/status").param("type", "ad").param("merchantUid", "AD-TEST"))
                .andExpect(status().isUnauthorized());
    }

    @Test
    void adminManageRequiresAuth() throws Exception {
        mockMvc.perform(get("/api/admin/manage/members"))
                .andExpect(status().isUnauthorized());
    }

    @Test
    void depositDiagnosticRequiresAuthentication() throws Exception {
        mockMvc.perform(get("/api/admin/payment-operations/deposit-invariants"))
                .andExpect(status().isUnauthorized());
    }

    @Test
    @org.springframework.security.test.context.support.WithMockUser(roles = "USER")
    void customerCannotReadDepositDiagnostic() throws Exception {
        mockMvc.perform(get("/api/admin/payment-operations/deposit-invariants"))
                .andExpect(status().isForbidden());
    }

    @Test
    @org.springframework.security.test.context.support.WithMockUser(roles = "BUSINESS")
    void businessCannotReadDepositDiagnostic() throws Exception {
        mockMvc.perform(get("/api/admin/payment-operations/deposit-invariants"))
                .andExpect(status().isForbidden());
    }

    @Test
    @org.springframework.security.test.context.support.WithMockUser(roles = "ADMIN")
    void adminCanReadDepositDiagnosticWithoutHttpCaching() throws Exception {
        mockMvc.perform(get("/api/admin/payment-operations/deposit-invariants").param("size", "1000"))
                .andExpect(status().isOk())
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath("$.success").value(true))
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath("$.data.content").isArray())
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.header().string(
                        "Cache-Control", org.hamcrest.Matchers.containsString("no-store")));
        mockMvc.perform(get("/api/admin/payment-operations/deposit-invariants")
                        .param("page", "2147483647").param("size", "100"))
                .andExpect(status().isBadRequest());
    }

    @Test
    void adPaymentOperationsRequireAuthForReadsAndWrites() throws Exception {
        mockMvc.perform(get("/api/admin/ad-payments")).andExpect(status().isUnauthorized());
        mockMvc.perform(post("/api/admin/ad-payments/1/refund")).andExpect(status().isUnauthorized());
        mockMvc.perform(post("/api/admin/ad-payments/1/reconcile")).andExpect(status().isUnauthorized());
    }

    @Test
    void chatReportsRequireAuthenticationForBothSubmissionAndAdministration() throws Exception {
        mockMvc.perform(post("/api/chat/rooms/1/reports")
                        .param("viewerRole", "MEMBER")
                        .contentType("application/json")
                        .content("{\"reason\":\"SPAM\"}"))
                .andExpect(status().isUnauthorized());
        mockMvc.perform(get("/api/admin/chat/reports"))
                .andExpect(status().isUnauthorized());
    }

    @Test
    @org.springframework.security.test.context.support.WithMockUser(roles = "BUSINESS")
    void businessRoleCannotReadTheAdminChatReportQueue() throws Exception {
        mockMvc.perform(get("/api/admin/chat/reports"))
                .andExpect(status().isForbidden());
    }

    @Test
    @org.springframework.security.test.context.support.WithMockUser(roles = "BUSINESS")
    void businessRoleCannotReadOrProcessTheAdminAdPaymentQueue() throws Exception {
        mockMvc.perform(get("/api/admin/ad-payments")).andExpect(status().isForbidden());
        mockMvc.perform(post("/api/admin/ad-payments/1/refund")).andExpect(status().isForbidden());
        mockMvc.perform(post("/api/admin/ad-payments/1/reconcile")).andExpect(status().isForbidden());
    }
}
