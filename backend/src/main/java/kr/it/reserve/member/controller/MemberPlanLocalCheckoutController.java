package kr.it.reserve.member.controller;

import kr.it.reserve.global.common.ApiResponse;
import kr.it.reserve.member.service.MemberPlanService;
import lombok.RequiredArgsConstructor;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RestController;

import java.time.Instant;

import static kr.it.reserve.member.controller.MemberPlanCheckoutAccess.reply;

@RestController
@Profile("local & !prod & !blue & !green")
@ConditionalOnProperty(name = "reserve.business-plan.test-member-id")
@RequiredArgsConstructor
public class MemberPlanLocalCheckoutController {
    private final MemberPlanService plans;
    private final MemberPlanCheckoutAccess access;

    public record BillingPeriod(Instant periodEnd) {}

    @PostMapping("/api/member/plan/test-checkout")
    public ResponseEntity<ApiResponse<MemberPlanService.Plan>> complete(@RequestHeader("X-Reserve-Member-Id") Long expectedMember,
            @RequestBody(required = false) MemberPlanService.TestCheckout request) {
        return reply(plans.completeTestCheckout(access.checkoutMember(expectedMember), request), "모의 결제 결과를 확인했어요.");
    }

    @PostMapping("/api/member/plan/test-billing/end-renewal")
    public ResponseEntity<ApiResponse<MemberPlanService.Plan>> endRenewal(@RequestHeader("X-Reserve-Member-Id") Long expectedMember,
            @RequestBody BillingPeriod period) {
        return reply(plans.endTestRenewal(access.checkoutMember(expectedMember), period.periodEnd()), "모의 갱신을 해지했어요.");
    }

    @PostMapping("/api/member/plan/test-billing/refund")
    public ResponseEntity<ApiResponse<MemberPlanService.Plan>> refund(@RequestHeader("X-Reserve-Member-Id") Long expectedMember,
            @RequestBody BillingPeriod period) {
        return reply(plans.requestTestRefund(access.checkoutMember(expectedMember), period.periodEnd()), "모의 환불 요청 결과를 확인했어요.");
    }
}
