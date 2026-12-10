package kr.it.reserve.member.recovery;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import kr.it.reserve.config.util.CookieUtil;
import kr.it.reserve.config.util.SecurityUtil;
import kr.it.reserve.global.common.ApiResponse;
import kr.it.reserve.global.error.MemberException;
import kr.it.reserve.global.ratelimit.IpExtractor;
import kr.it.reserve.global.ratelimit.RateLimiter;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.member.service.MemberWithdrawalService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.UUID;

@RestController
@RequiredArgsConstructor
public class WithdrawalRecoveryController {
    private final WithdrawalRecoveryService recovery;
    private final MemberWithdrawalService withdrawal;
    private final RateLimiter limiter;
    private final CookieUtil cookies;

    public record Policy(boolean enabled, int retentionDays) { }
    public record Code(@NotBlank @Size(max = 64) String value) {
        @Override public String toString() { return "Code[redacted]"; }
    }
    public record Review(@NotNull WithdrawalRecoveryService.Decision decision) { }

    @GetMapping("/api/auth/withdrawal-recovery-policy")
    public ApiResponse<Policy> policy(HttpServletResponse response) {
        noStore(response);
        return ApiResponse.success(new Policy(recovery.enabled(), WithdrawalRecoveryService.RETENTION_DAYS), "탈퇴 자료 복구 정책이에요.");
    }

    @PostMapping("/api/member/withdrawal-recovery/prepare")
    public ApiResponse<WithdrawalRecoveryService.Preparation> prepare(HttpServletRequest request, HttpServletResponse response) {
        noStore(response);
        Member member = limited(request, "prepare");
        return ApiResponse.success(recovery.prepare(member, SecurityUtil.getSessionId()), "복구코드를 발급했어요.");
    }

    @PostMapping("/api/member/withdrawal-recovery/complete")
    public ApiResponse<Void> complete(@Valid @RequestBody Code code, HttpServletRequest request, HttpServletResponse response) {
        noStore(response);
        Member member = limited(request, "complete");
        withdrawal.withdrawWithRecovery(member, SecurityUtil.getOAuthAuthenticationAt(), SecurityUtil.getSessionId(), code.value().strip());
        cookies.deleteCookie(response, "access_token");
        cookies.deleteCookie(response, "refresh_token");
        cookies.deleteCookie(response, "mfa_ticket");
        return ApiResponse.success(null, "회원 탈퇴가 완료됐어요.");
    }

    @PostMapping("/api/member/withdrawal-recovery/requests")
    public ApiResponse<WithdrawalRecoveryService.RequestStatus> requestRecovery(@Valid @RequestBody Code code,
            HttpServletRequest request, HttpServletResponse response) {
        noStore(response);
        return ApiResponse.success(recovery.submit(limited(request, "submit"), code.value().strip()), "복구 신청을 접수했어요.");
    }

    @GetMapping("/api/member/withdrawal-recovery/requests")
    public ApiResponse<List<WithdrawalRecoveryService.RequestStatus>> myRequests(HttpServletResponse response) {
        noStore(response);
        return ApiResponse.success(recovery.requests(SecurityUtil.getCurrentMember().getId()), "내 복구 신청을 불러왔어요.");
    }

    @GetMapping("/api/member/withdrawal-recovery/requests/{id}")
    public ApiResponse<WithdrawalRecoverySnapshot> approvedSnapshot(@PathVariable UUID id, HttpServletResponse response) {
        noStore(response);
        return ApiResponse.success(recovery.approvedSnapshot(SecurityUtil.getCurrentMember().getId(), id), "승인된 복구 자료를 불러왔어요.");
    }

    @GetMapping("/api/admin/withdrawal-recovery")
    public ApiResponse<WithdrawalRecoveryService.QueuePage> adminQueue(
            @RequestParam(defaultValue = "PENDING") WithdrawalRecoveryService.Status status,
            @RequestParam(defaultValue = "0") int page, HttpServletResponse response) {
        noStore(response);
        return ApiResponse.success(recovery.queue(status, page), "복구 신청 목록을 불러왔어요.");
    }

    @PostMapping("/api/admin/withdrawal-recovery/{id}/decision")
    public ApiResponse<WithdrawalRecoveryService.RequestStatus> review(@PathVariable UUID id,
            @Valid @RequestBody Review decision, HttpServletRequest request, HttpServletResponse response) {
        noStore(response);
        scopedMember(request);
        return ApiResponse.success(recovery.review(id, decision.decision()), "복구 신청을 처리했어요.");
    }

    private Member limited(HttpServletRequest request, String action) {
        Member member = scopedMember(request);
        String prefix = "withdrawal-recovery:" + action;
        if (!limiter.tryConsume(prefix + ":ip:" + IpExtractor.extract(request), RateLimiter.Policy.CODE_VERIFY)
                || !limiter.tryConsume(prefix + ":member:" + member.getId(), RateLimiter.Policy.CODE_VERIFY_ACCOUNT))
            throw new MemberException("복구 요청이 많아요. 잠시 뒤 다시 시도해주세요.", HttpStatus.TOO_MANY_REQUESTS);
        return member;
    }

    private static Member scopedMember(HttpServletRequest request) {
        Member member = SecurityUtil.getCurrentMember();
        if (!member.getId().toString().equals(request.getHeader("X-Reserve-Member-Id")))
            throw new MemberException("로그인 상태가 변경됐어요. 새로고침 후 다시 시도해주세요.", HttpStatus.CONFLICT);
        return member;
    }

    private static void noStore(HttpServletResponse response) {
        response.setHeader(HttpHeaders.CACHE_CONTROL, "no-store");
    }
}
