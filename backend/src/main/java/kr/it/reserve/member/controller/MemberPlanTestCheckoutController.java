package kr.it.reserve.member.controller;

import kr.it.reserve.config.util.SecurityUtil;
import kr.it.reserve.global.common.ApiResponse;
import kr.it.reserve.global.ratelimit.RateLimiter;
import kr.it.reserve.member.service.MemberPlanGatewayTestPayment;
import kr.it.reserve.member.service.MemberPlanService;
import kr.it.reserve.payment.dto.PaymentReceiptResponse;
import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Condition;
import org.springframework.context.annotation.ConditionContext;
import org.springframework.context.annotation.Conditional;
import org.springframework.core.type.AnnotatedTypeMetadata;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import static kr.it.reserve.member.controller.MemberPlanCheckoutAccess.reply;

@RestController
@Conditional(MemberPlanTestCheckoutController.Enabled.class)
@RequiredArgsConstructor
public class MemberPlanTestCheckoutController {
    static class Enabled implements Condition {
        @Override
        public boolean matches(ConditionContext context, AnnotatedTypeMetadata metadata) {
            var env = context.getEnvironment();
            return env.getProperty("reserve.business-plan.test-member-id", Long.class, 0L) > 0
                    && MemberPlanService.gatewayEnvironment(env);
        }
    }

    private final MemberPlanGatewayTestPayment gateway;
    private final MemberPlanCheckoutAccess access;

    @PostMapping("/api/member/plan/test-payment/prepare")
    public ResponseEntity<ApiResponse<MemberPlanService.GatewayTestPreparation>> prepare(
            @RequestHeader("X-Reserve-Member-Id") Long expectedMember, @RequestBody MemberPlanService.TestCheckout checkout) {
        return reply(gateway.prepare(access.checkoutMember(expectedMember), checkout), "테스트 결제 정보를 확인했어요.");
    }

    @PostMapping("/api/member/plan/test-payment/dispatch")
    public ResponseEntity<ApiResponse<MemberPlanService.Plan>> dispatch(@RequestHeader("X-Reserve-Member-Id") Long expectedMember,
            @RequestBody Dispatch request) {
        var resolved = gateway.dispatch(access.checkoutMember(expectedMember), request.merchantUid(), request.reopen());
        return resolved != null ? reply(resolved, "테스트 결제를 확인했어요.")
                : ResponseEntity.noContent().cacheControl(CacheControl.noStore()).build();
    }

    @PostMapping("/api/member/plan/test-payment/verify")
    public ResponseEntity<ApiResponse<MemberPlanService.Plan>> verify(@RequestHeader("X-Reserve-Member-Id") Long expectedMember,
            @RequestBody Order request) {
        return reply(gateway.verify(access.checkoutMember(expectedMember), request.merchantUid()), "테스트 결제를 확인했어요.");
    }

    @GetMapping("/api/member/plan/test-payment/receipt")
    public ResponseEntity<ApiResponse<PaymentReceiptResponse>> receipt(@RequestParam String merchantUid) {
        Long member = SecurityUtil.getCurrentMemberId();
        access.consume(member, RateLimiter.Policy.PAYMENT_RECEIPT);
        return reply(gateway.receipt(member, merchantUid), "테스트 영수증을 확인했어요.");
    }

    public record Order(String merchantUid) {}
    public record Dispatch(String merchantUid, boolean reopen) {}
}
