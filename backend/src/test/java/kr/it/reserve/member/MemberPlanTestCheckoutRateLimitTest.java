package kr.it.reserve.member;

import kr.it.reserve.config.util.SecurityUtil;
import kr.it.reserve.global.error.BusinessException;
import kr.it.reserve.global.ratelimit.RateLimiter;
import kr.it.reserve.member.controller.MemberPlanTestCheckoutController;
import kr.it.reserve.member.service.MemberPlanGatewayTestPayment;
import kr.it.reserve.member.controller.MemberPlanCheckoutAccess;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.mockStatic;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;

class MemberPlanTestCheckoutRateLimitTest {
    @Test
    void limitedTestVerificationsAndReceiptsDoNotReachTheGateway() {
        var gateway = mock(MemberPlanGatewayTestPayment.class);
        var limiter = mock(RateLimiter.class);
        var controller = new MemberPlanTestCheckoutController(gateway, new MemberPlanCheckoutAccess(limiter));
        try (var security = mockStatic(SecurityUtil.class)) {
            security.when(SecurityUtil::getCurrentMemberId).thenReturn(7L);
            assertThatThrownBy(() -> controller.verify(8L, new MemberPlanTestCheckoutController.Order("other-member")))
                    .isInstanceOfSatisfying(BusinessException.class, error -> assertThat(error.getStatus()).isEqualTo(HttpStatus.CONFLICT));
            assertThatThrownBy(() -> controller.verify(7L, new MemberPlanTestCheckoutController.Order("synthetic-order")))
                    .isInstanceOfSatisfying(BusinessException.class, error -> assertThat(error.getStatus()).isEqualTo(HttpStatus.TOO_MANY_REQUESTS));
            assertThatThrownBy(() -> controller.receipt("synthetic-order")).isInstanceOf(BusinessException.class);
        }
        verify(limiter).tryConsume("member:7", RateLimiter.Policy.PRO_TEST_CHECKOUT);
        verify(limiter).tryConsume("member:7", RateLimiter.Policy.PAYMENT_RECEIPT);
        verifyNoInteractions(gateway);
    }
}
