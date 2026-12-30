package kr.it.reserve.config.qrlogin;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import kr.it.reserve.config.jwt.JwtProperties;
import kr.it.reserve.config.util.CookieUtil;
import kr.it.reserve.config.util.SecurityUtil;
import kr.it.reserve.global.error.AuthException;
import kr.it.reserve.global.ratelimit.IpExtractor;
import kr.it.reserve.global.ratelimit.RateLimiter;
import kr.it.reserve.global.security.MemberRequestScope;
import kr.it.reserve.global.security.ip.IpLoginProtection;
import kr.it.reserve.global.common.ApiResponse;
import kr.it.reserve.member.dto.MemberResponse;
import kr.it.reserve.member.mfa.MfaService;
import lombok.RequiredArgsConstructor;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseCookie;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.HexFormat;
import java.util.Locale;
import java.util.UUID;
import java.util.regex.Pattern;

@RestController
@RequestMapping("/api/auth/qr-login")
@RequiredArgsConstructor
public class QrLoginController {
    private static final SecureRandom RANDOM = new SecureRandom();
    private static final Pattern ID = Pattern.compile("[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}");
    private static final Pattern CODE = Pattern.compile("[0-9]{6}");
    private static final Pattern PROOF = Pattern.compile("[A-Za-z0-9_-]{43}");
    private final QrLoginRequests requests;
    private final QrLoginSessionIssuer sessions;
    private final CookieUtil cookies;
    private final JwtProperties jwt;
    private final RateLimiter limits;
    private final MfaService mfa;
    private final ObjectProvider<IpLoginProtection> ipProtection;

    public record Start(boolean rememberMe, String previousId) {
        public Start(boolean rememberMe) { this(rememberMe, null); }
    }
    public record Exchange(String id) { }
    public record Approve(String id, String code) { }
    public record Challenge(String id, String code, int expiresIn, int interval) { }
    public record Outcome(String state, MemberResponse member, MfaService.View mfa) {
        static Outcome of(String state) { return new Outcome(state, null, null); }
    }

    @PostMapping("/requests")
    public ApiResponse<Challenge> create(@RequestBody Start start, HttpServletRequest request, HttpServletResponse response) {
        noCache(response);
        requireGuest();
        throttle("qr-start:" + IpExtractor.extract(request), RateLimiter.Policy.LOGIN, response, 60);
        retirePrevious(start.previousId(), request, response);
        var id = UUID.randomUUID().toString();
        var code = String.format(Locale.ROOT, "%06d", RANDOM.nextInt(1_000_000));
        var secret = new byte[32];
        RANDOM.nextBytes(secret);
        var proof = Base64.getUrlEncoder().withoutPadding().encodeToString(secret);
        long now = System.currentTimeMillis();
        var pending = new QrLoginRequests.Request(digest(proof), code, now + QrLoginRequests.LIFETIME_SECONDS * 1000L,
                start.rememberMe(), null);
        if (!requests.create(id, pending, now)) throw expired();
        browserCookie(response, id, proof, QrLoginRequests.LIFETIME_SECONDS + QrLoginRequests.POLL_SECONDS);
        return ApiResponse.success(new Challenge(id, code, QrLoginRequests.LIFETIME_SECONDS, QrLoginRequests.POLL_SECONDS), "휴대폰 승인을 기다려요.");
    }

    @PostMapping("/approve")
    public ApiResponse<Void> approve(@RequestBody Approve body, HttpServletRequest request, HttpServletResponse response) {
        noCache(response);
        var member = SecurityUtil.getCurrentMember();
        var sid = SecurityUtil.getSessionId();
        if (sid == null || !member.isTermsAgreed() || member.isAccountProtected()) throw AuthException.forbidden("현재 로그인 상태에서 승인할 수 없어요.");
        MemberRequestScope.require(request, member.getId());
        throttle("qr-approve:" + member.getId(), RateLimiter.Policy.LOGIN_METHOD_VERIFY, response, 60);
        requireId(body.id());
        var current = requests.current(body.id(), System.currentTimeMillis());
        if (current == null || current.approval() != null) throw expired();
        throttle("qr-code:" + body.id(), RateLimiter.Policy.LOGIN_ACCOUNT, response, 120);
        if (body.code() == null || !CODE.matcher(body.code()).matches() || !equal(current.displayCode(), body.code())) {
            throw AuthException.badRequest("QR을 띄운 화면의 숫자 6자리를 확인해주세요.");
        }
        var approval = new QrLoginRequests.Approval(member.getId(), sid, member.getAuthVersion());
        if (!requests.replace(body.id(), current, current.approvedBy(approval), System.currentTimeMillis())) throw expired();
        return ApiResponse.success(null, "로그인을 승인했어요.");
    }

    @PostMapping("/exchange")
    public ApiResponse<Outcome> exchange(@RequestBody Exchange body, HttpServletRequest request, HttpServletResponse response) {
        noCache(response);
        requireGuest();
        requireId(body.id());
        var proof = browserProof(request, body.id());
        if (proof == null) throw expired();
        throttle("qr-poll-ip:" + IpExtractor.extract(request), RateLimiter.Policy.MFA_LIFECYCLE, response, QrLoginRequests.POLL_SECONDS);
        var current = requests.current(body.id(), System.currentTimeMillis());
        if (current == null || !equal(current.proofHash(), digest(proof))) throw expired();
        throttle("qr-poll:" + body.id(), RateLimiter.Policy.MFA_LIFECYCLE_ACCOUNT, response, QrLoginRequests.POLL_SECONDS);
        if (current.approval() == null) return ApiResponse.success(Outcome.of("PENDING"), "휴대폰 승인을 기다려요.");
        if (!requests.replace(body.id(), current, null, System.currentTimeMillis())) throw expired();

        // 승인 요청을 한 번만 소비한 뒤 기존 인증 정책으로 새 브라우저의 세션을 발급해요.
        browserCookie(response, body.id(), "", 0);
        mfa.cancel(CookieUtil.getCookie(request, "mfa_ticket"));
        var login = sessions.issue(current);
        if (login.step() != null) {
            cookies.deleteCookie(response, "access_token");
            cookies.deleteCookie(response, "refresh_token");
            cookies.addCookie(response, "mfa_ticket", login.ticket().value(), login.ticket().persistent() ? 300 : -1);
            return ApiResponse.success(new Outcome("MFA", null, login.step()), "추가 인증이 필요해요.");
        }
        cookies.deleteCookie(response, "mfa_ticket");
        var session = login.session();
        cookies.addAuthCookies(response, session.accessToken(), session.refreshToken(), (int) jwt.getAccessTokenExpiration().toSeconds(),
                (int) session.refreshMaxAge().toSeconds(), session.persistent());
        ipProtection.ifAvailable(value -> value.writeBrowserCookie(request, response));
        return ApiResponse.success(new Outcome("COMPLETE", login.member(), null), "로그인됐어요.");
    }

    private void retirePrevious(String id, HttpServletRequest request, HttpServletResponse response) {
        if (id == null || !ID.matcher(id).matches()) return;
        var proof = browserProof(request, id);
        if (proof == null) return;
        String hash = digest(proof);
        // 휴대폰 승인이 새로고침과 겹치면 바뀐 상태를 한 번 더 확인해요.
        for (int attempt = 0; attempt < 2; attempt++) {
            var previous = requests.current(id, System.currentTimeMillis());
            if (previous == null) break;
            if (!equal(previous.proofHash(), hash)) return;
            if (requests.replace(id, previous, null, System.currentTimeMillis())) break;
        }
        browserCookie(response, id, "", 0);
    }

    private String browserProof(HttpServletRequest request, String id) {
        var values = CookieUtil.getCookieValues(request, cookieName(id));
        return values.size() == 1 && PROOF.matcher(values.getFirst()).matches() ? values.getFirst() : null;
    }

    private void throttle(String key, RateLimiter.Policy policy, HttpServletResponse response, int retryAfter) {
        if (!limits.tryConsume(key, policy)) {
            response.setHeader(HttpHeaders.RETRY_AFTER, Integer.toString(retryAfter));
            throw new AuthException("QR 요청이 너무 많아요. 잠시 후 다시 시도해주세요.", HttpStatus.TOO_MANY_REQUESTS);
        }
    }

    private static void requireGuest() {
        if (SecurityUtil.isLoggedIn()) throw new AuthException("이미 로그인되어 있어요.", HttpStatus.CONFLICT);
    }

    private static void requireId(String id) {
        if (id == null || !ID.matcher(id).matches()) throw expired();
    }

    private static AuthException expired() {
        return new AuthException("QR이 만료됐거나 사용할 수 없어요. 새 QR을 스캔해주세요.", HttpStatus.GONE);
    }

    private static void noCache(HttpServletResponse response) { response.setHeader(HttpHeaders.CACHE_CONTROL, "no-store"); }

    private String cookieName(String id) { return (requests.local() ? "" : "__Host-") + "reserve-qr-" + id; }

    private void browserCookie(HttpServletResponse response, String id, String proof, int maxAge) {
        response.addHeader(HttpHeaders.SET_COOKIE, ResponseCookie.from(cookieName(id), proof).secure(!requests.local())
                .httpOnly(true).sameSite("Strict").path("/").maxAge(maxAge).build().toString());
    }

    private static boolean equal(String a, String b) {
        return MessageDigest.isEqual(a.getBytes(StandardCharsets.US_ASCII), b.getBytes(StandardCharsets.US_ASCII));
    }

    private static String digest(String value) {
        try { return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.US_ASCII))); }
        catch (NoSuchAlgorithmException exception) { throw new IllegalStateException(exception); }
    }
}
