package kr.it.reserve.payment;

import kr.it.reserve.payment.controller.TestSettlementController;
import kr.it.reserve.payment.service.TestSettlementService;
import kr.it.reserve.global.error.PaymentException;
import kr.it.reserve.global.ratelimit.RateLimiter;
import kr.it.reserve.global.ratelimit.ResourceLimitException;
import kr.it.reserve.member.entity.Member;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.test.util.ReflectionTestUtils;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

class TestSettlementAvailabilityTest {
    @Test void disabledFeatureReportsPreparationAndStillBlocksFinancialActions() {
        var service = new TestSettlementService(null, null, null, null, null, null, null, null, null, null, null, null);
        ReflectionTestUtils.setField(service, "enabled", false);
        var controller = new TestSettlementController(service, new RateLimiter());
        assertThat(service.isEnabled()).isFalse();
        assertThatThrownBy(() -> service.page(1L, null, 0, null)).isInstanceOf(PaymentException.class)
                .hasMessage("가상 정산을 준비하고 있어요.");
        assertThatThrownBy(() -> service.simulate(1L, 1L, "invalid", null)).isInstanceOf(PaymentException.class);
        assertThat(controller.status().getData().enabled()).isFalse();
    }
    @Test void availabilityDoesNotQueryPayments() {
        var service = mock(TestSettlementService.class);
        when(service.isEnabled()).thenReturn(true);
        var controller = new TestSettlementController(service, new RateLimiter());
        assertThat(controller.status().getData().enabled()).isTrue();
        verify(service).isEnabled();
        verify(service).accountVerificationEnabled();
        verifyNoMoreInteractions(service);
    }

    @Test void rejectedReportsAndSimulationsDoNotReachTheSettlementService() {
        var service = mock(TestSettlementService.class);
        var limiter = mock(RateLimiter.class);
        var controller = new TestSettlementController(service, limiter);
        var owner = Member.builder().id(7L).build();
        assertThatThrownBy(() -> controller.monthly(2L, "2026-12", owner))
                .isInstanceOfSatisfying(ResourceLimitException.class, error -> {
                    assertThat(error.getStatus()).isEqualTo(HttpStatus.TOO_MANY_REQUESTS);
                    assertThat(error.retryAfterSeconds()).isEqualTo(60);
                });
        assertThatThrownBy(() -> controller.monthlyCsv(9L, "2026-11", owner)).isInstanceOf(ResourceLimitException.class);
        assertThatThrownBy(() -> controller.simulate(3L, new TestSettlementController.Request("request", 10L), owner))
                .isInstanceOf(ResourceLimitException.class);
        verify(limiter).tryConsume("member:7", RateLimiter.Policy.TEST_SETTLEMENT_READ);
        verify(limiter).tryConsume("member:7", RateLimiter.Policy.TEST_SETTLEMENT_EXPORT);
        verify(limiter).tryConsume("member:7", RateLimiter.Policy.TEST_SETTLEMENT_SIMULATE);
        verifyNoInteractions(service);
    }
}
