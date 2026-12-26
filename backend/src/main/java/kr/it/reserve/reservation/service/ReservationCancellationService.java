package kr.it.reserve.reservation.service;

import kr.it.reserve.member.entity.Member;
import kr.it.reserve.payment.entity.Payment.PaymentStatus;
import kr.it.reserve.payment.repository.PaymentRepository;
import kr.it.reserve.payment.service.PaymentReconciliationIssueService;
import kr.it.reserve.payment.service.PaymentService;
import kr.it.reserve.reservation.dto.ReservationCancellationResult;
import kr.it.reserve.reservation.dto.ReservationCancellationResult.PaymentOutcome;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

@Slf4j
@Service
@RequiredArgsConstructor
public class ReservationCancellationService {
    private final ReservationService reservations;
    private final PaymentRepository payments;
    private final PaymentService paymentService;
    private final PaymentReconciliationIssueService issues;

    @Transactional(propagation = Propagation.NEVER)
    public ReservationCancellationResult cancel(Long id, Member actor) {
        boolean newlyCancelled = reservations.cancelReservation(id, actor);
        try {
            return new ReservationCancellationResult(paymentOutcome(id, newlyCancelled));
        } catch (RuntimeException failure) {
            // 취소 커밋 이후 결제 조회에 실패해도 취소 실패로 반환하지 않는다.
            log.warn("Cancelled reservation payment check deferred: reservationId={}, errorType={}", id, failure.getClass().getSimpleName());
            return new ReservationCancellationResult(PaymentOutcome.UNCONFIRMED);
        }
    }

    private PaymentOutcome paymentOutcome(Long id, boolean newlyCancelled) {
        if (issues.hasFinancialConflict(id)) return PaymentOutcome.REVIEW_REQUIRED;
        if (newlyCancelled) {
            // 잠금 없이 최신 READY 한 건만 조회하며 늦게 승인된 결제는 기존 대사 관문으로 보낸다.
            var ready = payments.findFirstByReservation_IdAndStatusOrderByIdDesc(id, PaymentStatus.READY);
            if (ready.isPresent()) {
                switch (paymentService.reconcileStaleReadyPayment(ready.get().getId()).outcome()) {
                    case MANUAL_REVIEW_REQUIRED, PAID_RECOVERED -> { return PaymentOutcome.REVIEW_REQUIRED; }
                    case RETRY_REQUIRED, STILL_PENDING -> { return PaymentOutcome.UNCONFIRMED; }
                    case CLOSED_AS_NOT_PAID, ALREADY_RESOLVED -> { }
                }
            }
        }
        var statuses = payments.findStatusesForReservation(id);
        if (issues.hasFinancialConflict(id)) return PaymentOutcome.REVIEW_REQUIRED;
        if (statuses.contains(PaymentStatus.READY)) return PaymentOutcome.UNCONFIRMED;
        if (statuses.contains(PaymentStatus.REFUND_PENDING)) return PaymentOutcome.REFUND_PENDING;
        if (statuses.contains(PaymentStatus.REFUNDED) || statuses.contains(PaymentStatus.PARTIAL_REFUNDED)) return PaymentOutcome.REFUNDED;
        return PaymentOutcome.SETTLED;
    }
}
