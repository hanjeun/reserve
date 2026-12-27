package kr.it.reserve.member.mfa;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import kr.it.reserve.config.jwt.JwtProperties;
import kr.it.reserve.config.jwt.TokenProvider;
import kr.it.reserve.config.util.CookieUtil;
import kr.it.reserve.config.util.SecurityUtil;
import kr.it.reserve.global.common.ApiResponse;
import kr.it.reserve.global.error.AuthException;
import kr.it.reserve.global.ratelimit.IpExtractor;
import kr.it.reserve.global.ratelimit.RateLimiter;
import kr.it.reserve.member.entity.Member;
import lombok.RequiredArgsConstructor;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

@RestController
@RequiredArgsConstructor
public class MfaController {
    private final MfaService mfa;
    private final CookieUtil cookies;
    private final JwtProperties jwt;
    private final RateLimiter limiter;
    public record Login(Boolean rememberMe) { }
    public record Manage(@Size(max = 64) String password) {
        @Override public String toString() { return "Manage[redacted]"; }
    }
    public record LoginPolicy(@NotNull Boolean required) { }
    public record Code(@NotBlank @Size(max = 6) String code, Boolean loginRequired) {
        public Code(String code) { this(code, null); }
        @Override public String toString() { return "Code[redacted]"; }
    }
    public record Options(boolean registration) { }
    public record Registration(@NotBlank @Size(max = 65_536) String credential, @Size(max = 80) String name, Boolean loginRequired) {
        public Registration(String credential, String name) { this(credential, name, null); }
        @Override public String toString() { return "Registration[redacted]"; }
    }
    public record Proof(@NotBlank @Pattern(regexp = "TOTP|PASSKEY|BACKUP|EMAIL") String kind, @NotBlank @Size(max = 65_536) String proof) {
        @Override public String toString() { return "Proof[redacted]"; }
    }
    public record Removal(@NotBlank @Size(max = 36) String id) { }
    public record Finish(@Pattern(regexp = "[a-f0-9]{64}") String completionId, Boolean rememberBrowser, Boolean offerBrowserRegistration) {
        @Override public String toString() { return "Finish[redacted]"; }
    }
    public record CompletionReference(@NotBlank @Pattern(regexp = "[a-f0-9]{64}") String completionId) {
        @Override public String toString() { return "CompletionReference[redacted]"; }
    }
    public record CredentialRemoval(boolean sessionRenewed) { }
    public record Disable(boolean keepCurrentSession) { }
    public record Rename(@NotBlank @Size(max = 36) String id, @NotBlank @Size(max = 80) String name) {
        @Override public String toString() { return "Rename[redacted]"; }
    }
    public record Recovery(java.util.List<String> codes) {
        @Override public String toString() { return "Recovery[redacted]"; }
    }
    @ModelAttribute
    void noStore(HttpServletResponse response) { response.setHeader("Cache-Control", "no-store"); }

    @GetMapping("/api/member/mfa")
    public ApiResponse<MfaService.Settings> settings(@AuthenticationPrincipal Member member, HttpServletRequest request) {
        limit(request, member, false);
        return ok(mfa.settings(member));
    }
    @PostMapping("/api/member/mfa/manage")
    public ApiResponse<MfaService.View> manage(@AuthenticationPrincipal Member member, @Valid @RequestBody Manage body,
            HttpServletRequest request, HttpServletResponse response) {
        limit(request, member, body.password() != null && !body.password().isBlank());
        var ticket = mfa.beginManage(member, SecurityUtil.getSessionId(), SecurityUtil.getOAuthAuthenticationAt(), body.password(), SecurityUtil.isPersistentLogin(), ticket(request));
        cookies.addCookie(response, "mfa_ticket", ticket.value(), ticket.persistent() ? 300 : -1);
        return ok(mfa.status(ticket.value(), member, SecurityUtil.getSessionId()));
    }
    @PostMapping("/api/auth/mfa/status")
    public ApiResponse<MfaService.View> status(HttpServletRequest request, @AuthenticationPrincipal Member member) {
        limit(request, member, false);
        return ok(mfa.status(ticket(request), member, SecurityUtil.getSessionId()));
    }
    @PostMapping("/api/auth/mfa/passkey/login")
    public ApiResponse<MfaService.View> passkeyLogin(HttpServletRequest request, HttpServletResponse response, @RequestBody(required = false) Login body) {
        limit(request, null, false);
        mfa.cancel(ticket(request));
        var ticket = mfa.beginPasskeyLogin(body != null && Boolean.TRUE.equals(body.rememberMe()));
        cookies.deleteCookie(response, "access_token");
        cookies.deleteCookie(response, "refresh_token");
        cookies.addCookie(response, "mfa_ticket", ticket.value(), ticket.persistent() ? 300 : -1);
        return ok(mfa.status(ticket.value(), null, null));
    }
    @PostMapping("/api/auth/mfa/totp/setup")
    public ApiResponse<MfaService.TotpSetup> setup(HttpServletRequest request, @AuthenticationPrincipal Member member) {
        limit(request, member, false);
        return ok(mfa.beginTotp(ticket(request), member, SecurityUtil.getSessionId()));
    }
    @PostMapping("/api/auth/mfa/totp/confirm")
    public ApiResponse<Recovery> confirmTotp(HttpServletRequest request, HttpServletResponse response, @AuthenticationPrincipal Member member, @Valid @RequestBody Code body) {
        limit(request, member, true);
        var result = mfa.confirmTotp(ticket(request), member, SecurityUtil.getSessionId(), body.code(), body.loginRequired());
        renewCookies(response, result.session());
        return ok(new Recovery(result.codes()));
    }
    @PostMapping("/api/auth/mfa/passkey/options")
    public ApiResponse<String> options(HttpServletRequest request, @AuthenticationPrincipal Member member, @RequestBody Options body) {
        limit(request, member, false);
        return ok(mfa.beginPasskey(ticket(request), member, SecurityUtil.getSessionId(), body.registration()));
    }
    @PostMapping("/api/auth/mfa/passkey/confirm")
    public ApiResponse<Recovery> confirmPasskey(HttpServletRequest request, HttpServletResponse response, @AuthenticationPrincipal Member member, @Valid @RequestBody Registration body) {
        limit(request, member, true);
        var result = mfa.confirmPasskey(ticket(request), member, SecurityUtil.getSessionId(), body.credential(), body.name(), body.loginRequired());
        renewCookies(response, result.session());
        return ok(new Recovery(result.codes()));
    }
    @PostMapping("/api/auth/mfa/verify")
    public ApiResponse<MfaService.View> verify(HttpServletRequest request, HttpServletResponse response, @AuthenticationPrincipal Member member, @Valid @RequestBody Proof body) {
        limit(request, member, true);
        var result = mfa.verify(ticket(request), member, SecurityUtil.getSessionId(), body.kind(), body.proof());
        if (result.session() != null) {
            cookies.addAuthCookies(response, result.session().accessToken(), result.session().refreshToken(),
                    (int) jwt.getAccessTokenExpiration().toSeconds(), (int) result.session().refreshMaxAge().toSeconds(), result.session().persistent());
        }
        return ok(result.view());
    }
    @PostMapping("/api/auth/mfa/email/send")
    public ApiResponse<Void> sendEmail(HttpServletRequest request, @AuthenticationPrincipal Member member) {
        limit(request, member, false);
        if (!limiter.tryConsume("risk-email:" + IpExtractor.extract(request), RateLimiter.Policy.EMAIL_SEND))
            throw new AuthException("인증 요청이 많아요. 잠시 후 다시 시도해주세요.", org.springframework.http.HttpStatus.TOO_MANY_REQUESTS);
        kr.it.reserve.email.service.EmailDelivery.await(mfa.sendRiskEmail(ticket(request), member, SecurityUtil.getSessionId()));
        return ok(null);
    }
    @PostMapping("/api/auth/mfa/finish")
    public ApiResponse<java.util.Map<String, String>> finish(HttpServletRequest request, HttpServletResponse response, @AuthenticationPrincipal Member member,
            @Valid @RequestBody(required = false) Finish body) {
        limit(request, member, false);
        var result = mfa.finish(ticket(request), member, SecurityUtil.getSessionId(),
                body == null ? null : body.completionId(), body == null ? null : body.rememberBrowser(),
                body != null && Boolean.TRUE.equals(body.offerBrowserRegistration()));
        if (result.session() != null) {
            cookies.addAuthCookies(response, result.session().accessToken(), result.session().refreshToken(),
                    (int) jwt.getAccessTokenExpiration().toSeconds(), (int) result.session().refreshMaxAge().toSeconds(), result.session().persistent());
        }
        mfa.writeBrowserCookie(request, response);
        if (result.browserRegistrationAvailable()) return ok(java.util.Map.of("browserRegistration", "AVAILABLE"));
        cookies.deleteCookie(response, "mfa_ticket");
        String browser = mfa.browserResult();
        return ok(browser == null ? java.util.Map.of() : java.util.Map.of("browser", browser));
    }
    @PostMapping("/api/member/mfa/remember-browser")
    public ApiResponse<Void> rememberBrowser(HttpServletRequest request, HttpServletResponse response,
            @AuthenticationPrincipal Member member, @Valid @RequestBody CompletionReference body) {
        limit(request, member, false);
        mfa.rememberAfterLogin(ticket(request), body.completionId(), member, SecurityUtil.getSessionId());
        mfa.writeBrowserCookie(request, response);
        return ok(null);
    }

    @PostMapping("/api/auth/mfa/completion")
    public ApiResponse<Void> completion(HttpServletRequest request, @AuthenticationPrincipal Member member,
            @Valid @RequestBody CompletionReference body) {
        limit(request, member, false);
        mfa.confirmCompletion(body.completionId(), member, SecurityUtil.getSessionId());
        return ok(null);
    }
    @PostMapping("/api/auth/mfa/defer")
    public ApiResponse<Void> defer(HttpServletRequest request, HttpServletResponse response, @AuthenticationPrincipal Member member) {
        limit(request, member, false);
        var result = mfa.deferEnrollment(ticket(request), member, SecurityUtil.getSessionId());
        cookies.addAuthCookies(response, result.session().accessToken(), result.session().refreshToken(),
                (int) jwt.getAccessTokenExpiration().toSeconds(), (int) result.session().refreshMaxAge().toSeconds(), result.session().persistent());
        cookies.deleteCookie(response, "mfa_ticket");
        return ok(null);
    }
    @PostMapping("/api/auth/mfa/cancel")
    public ApiResponse<Void> cancel(HttpServletRequest request, HttpServletResponse response, @AuthenticationPrincipal Member member) {
        if (!limiter.tryConsume("mfa-cancel:" + IpExtractor.extract(request), RateLimiter.Policy.MFA_CANCEL))
            throw new AuthException("요청이 많아요. 잠시 후 다시 시도해주세요.", org.springframework.http.HttpStatus.TOO_MANY_REQUESTS);
        mfa.cancel(ticket(request));
        cookies.deleteCookie(response, "mfa_ticket");
        return ok(null);
    }
    @PostMapping("/api/auth/mfa/recovery")
    public ApiResponse<Recovery> recovery(HttpServletRequest request, HttpServletResponse response, @AuthenticationPrincipal Member member) {
        limit(request, member, false);
        var result = mfa.regenerateRecovery(ticket(request), member, SecurityUtil.getSessionId());
        cookies.addAuthCookies(response, result.session().accessToken(), result.session().refreshToken(),
                (int) jwt.getAccessTokenExpiration().toSeconds(), (int) result.session().refreshMaxAge().toSeconds(), result.session().persistent());
        return ok(new Recovery(result.codes()));
    }
    @PostMapping("/api/auth/mfa/remove")
    public ApiResponse<CredentialRemoval> remove(HttpServletRequest request, HttpServletResponse response, @AuthenticationPrincipal Member member, @Valid @RequestBody Removal body) {
        limit(request, member, false);
        var result = mfa.remove(ticket(request), member, SecurityUtil.getSessionId(), body.id());
        renewCookies(response, result.session());
        cookies.deleteCookie(response, "mfa_ticket");
        return ok(new CredentialRemoval(result.session() != null));
    }
    @PostMapping("/api/auth/mfa/rename")
    public ApiResponse<MfaService.Settings> rename(HttpServletRequest request, @AuthenticationPrincipal Member member, @Valid @RequestBody Rename body) {
        limit(request, member, false);
        return ok(mfa.rename(ticket(request), member, SecurityUtil.getSessionId(), body.id(), body.name()));
    }
    @PostMapping("/api/member/mfa/login-policy")
    public ApiResponse<CredentialRemoval> loginPolicy(HttpServletRequest request, HttpServletResponse response, @AuthenticationPrincipal Member member,
            @Valid @RequestBody LoginPolicy body) {
        limit(request, member, false);
        var result = mfa.changeLoginPolicy(ticket(request), member, SecurityUtil.getSessionId(), body.required());
        renewCookies(response, result.session());
        cookies.deleteCookie(response, "mfa_ticket");
        return ok(new CredentialRemoval(result.session() != null));
    }
    @PostMapping("/api/auth/mfa/disable")
    public ApiResponse<CredentialRemoval> disable(HttpServletRequest request, HttpServletResponse response, @AuthenticationPrincipal Member member,
            @RequestBody(required = false) Disable body) {
        limit(request, member, false);
        var result = mfa.disable(ticket(request), member, SecurityUtil.getSessionId(), body != null && body.keepCurrentSession());
        renewCookies(response, result.session());
        cookies.deleteCookie(response, "mfa_ticket");
        return ok(new CredentialRemoval(result.session() != null));
    }
    private void renewCookies(HttpServletResponse response, TokenProvider.IssuedSession session) {
        if (session != null) cookies.addAuthCookies(response, session.accessToken(), session.refreshToken(),
                (int) jwt.getAccessTokenExpiration().toSeconds(), (int) session.refreshMaxAge().toSeconds(), session.persistent());
    }
    private static <T> ApiResponse<T> ok(T value) { return ApiResponse.success(value, "요청을 처리했어요."); }
    private String ticket(HttpServletRequest request) { return CookieUtil.getCookie(request, "mfa_ticket"); }
    private void limit(HttpServletRequest request, Member member, boolean proof) {
        if (!limiter.tryConsume("mfa:" + IpExtractor.extract(request), proof ? RateLimiter.Policy.CODE_VERIFY : RateLimiter.Policy.MFA_LIFECYCLE)
                || !proof && member != null && !limiter.tryConsume("mfa-flow-member:" + member.getId(), RateLimiter.Policy.MFA_LIFECYCLE_ACCOUNT))
            throw new AuthException(proof ? "인증 시도가 많아요. 잠시 후 다시 시도해주세요."
                    : "요청이 많아요. 잠시 후 다시 시도해주세요.", org.springframework.http.HttpStatus.TOO_MANY_REQUESTS);
    }
}
