package kr.it.reserve.member.service;

import kr.it.reserve.global.error.BusinessException;
import kr.it.reserve.global.error.PaymentException;
import kr.it.reserve.payment.dto.PaymentReceiptResponse;
import kr.it.reserve.payment.dto.PortoneV2PaymentResponse;
import kr.it.reserve.payment.service.PortoneService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

import java.time.Instant;
import java.time.format.DateTimeParseException;
import java.time.temporal.ChronoUnit;
import java.util.Objects;

@Service
@RequiredArgsConstructor
public class MemberPlanGatewayTestPayment {
    private final MemberPlanService plans;
    private final PortoneService portone;

    public MemberPlanService.GatewayTestPreparation prepare(Long memberId, MemberPlanService.TestCheckout checkout) {
        return plans.prepareGatewayTestPayment(memberId, checkout, portone.getStoreId());
    }

    public MemberPlanService.Plan verify(Long memberId, String merchantUid) {
        return inspectDispatchedOrder(memberId, merchantUid, false);
    }

    public PaymentReceiptResponse receipt(Long memberId, String merchantUid) {
        var order = plans.getDispatchedGatewayTestOrder(memberId, merchantUid);
        if (order.approvedAt() == null || order.closed() || !Objects.equals(order.storeId(), portone.getStoreId())) {
            throw new BusinessException("승인된 테스트 결제의 영수증을 확인할 수 있어요.", HttpStatus.NOT_FOUND);
        }
        var payment = lookup(order.merchantUid());
        if (payment == null) throw invalidProof();
        requireMatchingPayment(order, payment);
        if (!payment.isPaid() || !Long.valueOf(0).equals(payment.getCancelledAmount()) || !matchesMethod(order.paymentBrand(), payment)) {
            throw invalidProof();
        }
        return new PaymentReceiptResponse("PRO_TEST", merchantUid, payment.getReceiptUrl(), payment.getPayMethod(), payment.getPgProvider());
    }

    public MemberPlanService.Plan dispatch(Long memberId, String merchantUid, boolean reopen) {
        if (reopen) return inspectDispatchedOrder(memberId, merchantUid, true);
        plans.dispatchGatewayTestPayment(memberId, merchantUid);
        return null;
    }

    private MemberPlanService.Plan inspectDispatchedOrder(Long memberId, String merchantUid, boolean reopen) {
        var order = plans.getDispatchedGatewayTestOrder(memberId, merchantUid);
        if (order.approvedAt() != null || order.closed()) return plans.get(memberId);
        if (!Objects.equals(order.storeId(), portone.getStoreId())) throw invalidProof();
        // PG 조회는 회원 행을 잠그기 전에 끝낸다.
        PortoneV2PaymentResponse payment = lookup(order.merchantUid());
        if (payment != null) {
            requireMatchingPayment(order, payment);
            if (!"READY".equals(payment.getStatus()) || !Long.valueOf(0).equals(payment.getCancelledAmount())) {
                return resolvePayment(memberId, order, payment);
            }
        }
        return reopen ? plans.confirmGatewayTestReopen(memberId, merchantUid) : plans.get(memberId);
    }

    private PortoneV2PaymentResponse lookup(String merchantUid) {
        try {
            var payment = portone.getPaymentInfo(merchantUid);
            if (payment == null) throw new BusinessException("테스트 결제의 승인을 확인하지 못했어요.", HttpStatus.CONFLICT);
            return payment;
        } catch (PaymentException failure) {
            if (failure.getStatus() == HttpStatus.NOT_FOUND) return null;
            throw failure;
        }
    }

    private static void requireMatchingPayment(MemberPlanTestOrders.GatewayOrder order, PortoneV2PaymentResponse payment) {
        var channel = payment.getChannel();
        if (!order.merchantUid().equals(payment.getPaymentId()) || !order.storeId().equals(payment.getStoreId())
                || payment.getAmount() != order.amount() || !"KRW".equals(payment.getCurrency())
                || channel == null || !"TEST".equals(channel.getType()) || !order.channelKey().equals(channel.getKey())
                || payment.hasUnsettledCancellation()) throw invalidProof();
    }

    private MemberPlanService.Plan resolvePayment(Long memberId, MemberPlanTestOrders.GatewayOrder order,
                                                  PortoneV2PaymentResponse payment) {
        Long cancelled = payment.getCancelledAmount();
        String status = payment.getStatus();
        if (("FAILED".equals(status) && Long.valueOf(0).equals(cancelled))
                || ("CANCELLED".equals(status) && Long.valueOf(order.amount()).equals(cancelled))) {
            return plans.closeGatewayTestOrder(memberId, order.merchantUid());
        }
        if (!payment.isPaid() || !Long.valueOf(0).equals(cancelled)) {
            throw new BusinessException("테스트 결제의 승인을 확인하지 못했어요.", HttpStatus.CONFLICT);
        }
        if (!matchesMethod(order.paymentBrand(), payment)) throw invalidProof();
        Instant approvedAt;
        try {
            if (payment.getPaidAt() == null) throw invalidProof();
            approvedAt = Instant.parse(payment.getPaidAt()).truncatedTo(ChronoUnit.SECONDS);
        } catch (DateTimeParseException invalid) {
            throw invalidProof();
        }
        if (approvedAt.isBefore(order.acceptedAt()) || approvedAt.isAfter(Instant.now())) throw invalidProof();
        return plans.activateGatewayTestOrder(memberId, order.merchantUid(), approvedAt);
    }

    private boolean matchesMethod(String brand, PortoneV2PaymentResponse payment) {
        if ("CARD".equals(brand)) return "PaymentMethodCard".equals(payment.getPayMethod());
        String provider = payment.getPgProvider();
        return "PaymentMethodEasyPay".equals(payment.getPayMethod()) && provider != null
                && brand.equalsIgnoreCase(provider.replace("_", ""));
    }

    private static BusinessException invalidProof() {
        return new BusinessException("테스트 주문과 결제 정보가 일치하지 않아요.", HttpStatus.CONFLICT);
    }
}
