package kr.it.reserve.member.controller;

import kr.it.reserve.config.util.SecurityUtil;
import kr.it.reserve.global.common.ApiResponse;
import kr.it.reserve.global.error.BusinessException;
import kr.it.reserve.global.ratelimit.RateLimiter;
import kr.it.reserve.global.ratelimit.ResourceLimitException;
import lombok.RequiredArgsConstructor;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;

@org.springframework.stereotype.Component
@RequiredArgsConstructor
public class MemberPlanCheckoutAccess {
    private final RateLimiter limiter;

    Long checkoutMember(Long expectedMember) {
        Long memberId = SecurityUtil.getCurrentMemberId();
        if (!memberId.equals(expectedMember)) throw new BusinessException("로그인한 계정이 변경됐어요.", HttpStatus.CONFLICT);
        consume(memberId, RateLimiter.Policy.PRO_TEST_CHECKOUT);
        return memberId;
    }

    void consume(Long member, RateLimiter.Policy policy) {
        if (!limiter.tryConsume("member:" + member, policy)) {
            throw ResourceLimitException.exceeded("프로 테스트 결제", policy.refillDuration().toMillis());
        }
    }

    static <T> ResponseEntity<ApiResponse<T>> reply(T data, String message) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(ApiResponse.success(data, message));
    }
}
