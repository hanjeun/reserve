package kr.it.reserve.config.qrlogin;

import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.Cookie;
import kr.it.reserve.config.jwt.TokenProvider;
import kr.it.reserve.config.jwt.repository.RefreshTokenRepository;
import kr.it.reserve.member.entity.AuthProvider;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.member.entity.Role;
import kr.it.reserve.member.repository.MemberRepository;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest(properties = {"server.env=local", "spring.datasource.url=jdbc:h2:mem:reserveQrTest"})
@AutoConfigureMockMvc
class QrLoginIntegrationTest {
    private static final String BASE = "/api/auth/qr-login";
    @Autowired MockMvc browser;
    @Autowired ObjectMapper json;
    @Autowired MemberRepository members;
    @Autowired RefreshTokenRepository sessions;
    @Autowired TokenProvider tokens;

    @Test void oneBrowserGetsOneNewSessionAfterThePhoneMatchesTheCode() throws Exception {
        var phone = member(false);
        var existing = tokens.issueVerifiedSession(phone, null, "PASSKEY", false);
        var challenge = create("/api/v1/auth/qr-login", false);
        assertThat(challenge.proof().isHttpOnly()).isTrue();
        assertThat(challenge.proof().getMaxAge()).isEqualTo(125);
        exchange(challenge, BASE).andExpect(jsonPath("$.data.state").value("PENDING"));
        browser.perform(post(BASE + "/exchange").servletPath(BASE + "/exchange").cookie(challenge.proof())
                .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsBytes(new QrLoginController.Exchange(challenge.id()))))
                .andExpect(status().isForbidden());

        browser.perform(send(BASE + "/approve", new QrLoginController.Approve(challenge.id(), challenge.code())))
                .andExpect(status().isUnauthorized());
        var wrong = "123456".equals(challenge.code()) ? "123457" : "123456";
        approve(challenge, existing, wrong).andExpect(status().isBadRequest());
        approve(challenge, existing, challenge.code()).andExpect(status().isOk());
        approve(challenge, existing, challenge.code()).andExpect(status().isGone());

        browser.perform(send(BASE + "/exchange", new QrLoginController.Exchange(challenge.id())))
                .andExpect(status().isGone());
        var response = exchange(challenge, BASE).andExpect(jsonPath("$.data.state").value("COMPLETE"))
                .andReturn().getResponse();
        var desktopToken = response.getCookie("access_token");
        assertThat(desktopToken).isNotNull();
        assertThat(desktopToken.getMaxAge()).isNegative();
        assertThat(tokens.getLoginMethod(desktopToken.getValue())).isEqualTo("QR");
        assertThat(tokens.getSessionId(desktopToken.getValue())).isNotEqualTo(tokens.getSessionId(existing.accessToken()));
        assertThat(tokens.verifyAuthentication(desktopToken.getValue()).member().getId()).isEqualTo(phone.getId());
        assertThat(sessions.findByMemberId(phone.getId())).hasSize(2);
        exchange(challenge, BASE).andExpect(status().isGone());
    }

    @Test void existingAdditionalAuthenticationStillAppliesOnTheNewBrowser() throws Exception {
        var phone = member(true);
        var existing = tokens.issueVerifiedSession(phone, null, "PASSKEY", false);
        var challenge = create(BASE, true);
        approve(challenge, existing, challenge.code()).andExpect(status().isOk());
        var response = exchange(challenge, BASE).andExpect(jsonPath("$.data.state").value("MFA"))
                .andExpect(jsonPath("$.data.mfa.mfaRequired").value(true)).andReturn().getResponse();
        assertThat(response.getCookie("access_token").getMaxAge()).isZero();
        assertThat(response.getCookie("mfa_ticket").isHttpOnly()).isTrue();
        assertThat(sessions.findByMemberId(phone.getId())).hasSize(1);
    }

    @Test void aPhoneSessionRevokedAfterApprovalCannotSignInTheBrowser() throws Exception {
        var phone = member(false);
        var existing = tokens.issueVerifiedSession(phone, null, "PASSKEY", false);
        var challenge = create(BASE, false);
        approve(challenge, existing, challenge.code()).andExpect(status().isOk());
        sessions.deleteAll(sessions.findByMemberId(phone.getId()));
        exchange(challenge, BASE).andExpect(status().isGone());
        assertThat(sessions.findByMemberId(phone.getId())).isEmpty();
    }

    @Test void refreshingFromTheRequestingBrowserRetiresTheOldQr() throws Exception {
        var challenge = create(BASE, false);
        var refresh = new QrLoginController.Start(false, challenge.id());
        browser.perform(send(BASE + "/requests", refresh)).andExpect(status().isOk());
        exchange(challenge, BASE).andExpect(jsonPath("$.data.state").value("PENDING"));

        var nextResponse = browser.perform(send(BASE + "/requests", refresh).cookie(challenge.proof()))
                .andExpect(status().isOk()).andReturn().getResponse();
        assertThat(nextResponse.getCookie(challenge.proof().getName()).getMaxAge()).isZero();
        var nextData = json.readTree(nextResponse.getContentAsString()).get("data");
        assertThat(nextData.get("id").asText()).isNotEqualTo(challenge.id());
        exchange(challenge, BASE).andExpect(status().isGone());
    }

    private Member member(boolean protectedLogin) {
        return members.saveAndFlush(Member.builder().name("QR 검증 회원").email("qr-" + UUID.randomUUID() + "@example.test")
                .provider(AuthProvider.LOCAL).role(Role.USER).termsAgreed(true).accountRecoveryMfaRequired(protectedLogin).build());
    }

    private Challenge create(String base, boolean remember) throws Exception {
        var response = browser.perform(send(base + "/requests", new QrLoginController.Start(remember)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.expiresIn").value(120)).andReturn().getResponse();
        var data = json.readTree(response.getContentAsString()).get("data");
        var id = data.get("id").asText();
        return new Challenge(id, data.get("code").asText(), response.getCookie("reserve-qr-" + id));
    }

    private ResultActions approve(Challenge challenge, TokenProvider.IssuedSession session, String code) throws Exception {
        return browser.perform(send(BASE + "/approve", new QrLoginController.Approve(challenge.id(), code))
                .cookie(new Cookie("access_token", session.accessToken())));
    }

    private ResultActions exchange(Challenge challenge, String base) throws Exception {
        return browser.perform(send(base + "/exchange", new QrLoginController.Exchange(challenge.id())).cookie(challenge.proof()));
    }

    private MockHttpServletRequestBuilder send(String path, Object body) throws Exception {
        return post(path).servletPath(path).header("Sec-Fetch-Site", "same-origin")
                .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsBytes(body));
    }

    private record Challenge(String id, String code, Cookie proof) { }
}
