package kr.it.reserve.payment.controller;

import jakarta.servlet.http.HttpServletResponse;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.Size;
import kr.it.reserve.config.util.SecurityUtil;
import kr.it.reserve.global.common.ApiResponse;
import kr.it.reserve.global.ratelimit.RateLimiter;
import kr.it.reserve.global.ratelimit.ResourceLimitException;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.payment.service.TestSettlementAccountService;
import lombok.RequiredArgsConstructor;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.*;

import java.util.UUID;

@Validated
@RestController
@RequiredArgsConstructor
@RequestMapping("/api/business/settlements/{storeId}/account")
@PreAuthorize("hasAnyRole('BUSINESS', 'ADMIN')")
public class TestSettlementAccountController {
    private final TestSettlementAccountService accounts;
    private final RateLimiter limiter;

    public record Create(@NotBlank @Size(max = 8) String bank, @NotBlank @Pattern(regexp = "[0-9]{10}") String accountNumber,
                         @NotBlank @Size(max = 40) String holder) {
        @Override public String toString() { return "Create[redacted]"; }
    }
    public record Verify(@NotNull UUID challengeId, @NotBlank @Pattern(regexp = "[0-9]{6}") String code) {
        @Override public String toString() { return "Verify[redacted]"; }
    }
    public record Current(TestSettlementAccountService.Account account) {}

    @ModelAttribute void privateResponse(HttpServletResponse response) { response.setHeader("Cache-Control", "no-store"); }

    @GetMapping
    public ApiResponse<Current> get(@PathVariable @Positive long storeId, @AuthenticationPrincipal Member actor) {
        limit(actor, RateLimiter.Policy.TEST_SETTLEMENT_READ);
        return ApiResponse.success(new Current(accounts.account(storeId, actor)), "TEST 정산 계좌를 확인했어요.");
    }

    @PostMapping("/challenge")
    public ApiResponse<TestSettlementAccountService.Challenge> start(@PathVariable @Positive long storeId,
            @AuthenticationPrincipal Member actor, @Valid @RequestBody Create body) {
        limit(actor, RateLimiter.Policy.TEST_SETTLEMENT_ACCOUNT_START);
        return ApiResponse.success(accounts.start(storeId, actor, SecurityUtil.getSessionId(), body.bank(), body.accountNumber(), body.holder()),
                "TEST 입금 내역을 만들었어요.");
    }

    @PostMapping("/verify")
    public ApiResponse<TestSettlementAccountService.Account> verify(@PathVariable @Positive long storeId,
            @AuthenticationPrincipal Member actor, @Valid @RequestBody Verify body) {
        limit(actor, RateLimiter.Policy.TEST_SETTLEMENT_ACCOUNT_VERIFY);
        return ApiResponse.success(accounts.verify(storeId, actor, SecurityUtil.getSessionId(), body.challengeId(), body.code()),
                "TEST 정산 계좌를 인증했어요.");
    }

    private void limit(Member member, RateLimiter.Policy policy) {
        if (!limiter.tryConsume("member:" + member.getId(), policy))
            throw ResourceLimitException.exceeded("TEST 정산 계좌", policy.refillDuration().toMillis());
    }
}
