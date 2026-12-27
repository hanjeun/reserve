package kr.it.reserve.payment.scheduler;

import kr.it.reserve.payment.dto.PortoneV2PaymentResponse;
import kr.it.reserve.payment.dto.UnresolvedRefundView;
import kr.it.reserve.payment.entity.Payment;
import kr.it.reserve.payment.entity.PaymentReconciliationIssue;
import kr.it.reserve.payment.entity.RefundAttempt;
import kr.it.reserve.payment.repository.PaymentRepository;
import kr.it.reserve.payment.repository.RefundAttemptRepository;
import kr.it.reserve.payment.service.PaymentReconciliationIssueService;
import kr.it.reserve.payment.service.PaymentService;
import kr.it.reserve.payment.service.PortoneService;
import kr.it.reserve.payment.service.RefundLedgerService;
import kr.it.reserve.payment.service.RefundSettlementPolicy;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.data.domain.PageRequest;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.time.Duration;
import java.time.LocalDateTime;
import java.util.List;

/**
 * 이미 발신한 환불의 미확정 결과를 PG에서 재조회한다. 응답 유실을 새 취소 요청으로 해결하지 않는다.
 * 명시적 READY_TO_DISPATCH 작업만 단일 선점을 거쳐 최초 발신하고 기존 미결 건은 상태를 확인한다.
 * RefundSettlementPolicy가 누적 취소액·개별 취소 ID·상태·금액을 대조한다.
 * 근거가 충돌하거나 미결 시도가 여럿이면 자동 확정하지 않고 운영 대사 대상으로 남긴다.
 */
@Slf4j
@Component
@RequiredArgsConstructor
public class RefundReconciliationScheduler {

    /** 방금 만들어진 원장 행은 건드리지 않는다 — 지금 환불이 진행 중일 수 있다. */
    private static final Duration SETTLE_DELAY = Duration.ofMinutes(2);
    private static final int BATCH_SIZE = 100;

    /** 이 횟수를 넘도록 결말이 안 나면 자동 판정을 포기하고 사람을 부른다. */
    private static final int GIVE_UP_AFTER_ATTEMPTS = 20;

    private final RefundAttemptRepository refundAttemptRepository;
    private final PaymentRepository paymentRepository;
    private final PortoneService portoneService;
    private final PaymentService paymentService;
    private final RefundLedgerService refundLedgerService;
    private final PaymentReconciliationIssueService reconciliationIssueService;
    private long afterId;
    private long throughId;

    /**
     * 5분마다. 미결 건이 없으면 아무 일도 하지 않는다(정상 상태).
     *
     * <p>{@code fixedDelay} 라 앞 회차가 끝난 뒤 5분을 센다 — PG 응답이 느려도 회차가 겹치지 않는다.
     */
    @kr.it.reserve.global.scheduling.SharedSweep("refund-reconciliation")
    @Scheduled(fixedDelay = 5 * 60 * 1000, initialDelay = 60 * 1000)
    @Transactional(propagation = Propagation.NEVER)
    public synchronized void reconcileUnresolvedRefunds() {
        LocalDateTime cutoff = LocalDateTime.now(Clock.systemDefaultZone()).minus(SETTLE_DELAY);
        if (throughId == 0) throughId = refundAttemptRepository.findMaximumAttemptId();
        if (throughId == 0) return;
        List<UnresolvedRefundView> unresolved = refundAttemptRepository.findUnresolvedBefore(
                RefundAttempt.UNRESOLVED, cutoff, afterId, throughId, PageRequest.of(0, BATCH_SIZE));
        // 이번 순회에서 새 주문이 계속 생겨도 앞쪽 미결 건을 다시 볼 기회를 보장한다.
        if (unresolved.size() < BATCH_SIZE || unresolved.getLast().attemptId() >= throughId) {
            afterId = 0;
            throughId = 0;
        } else {
            afterId = unresolved.getLast().attemptId();
        }
        if (unresolved.isEmpty()) return;
        log.info("Refund reconciliation started: unresolved={}", unresolved.size());

        for (UnresolvedRefundView view : unresolved) {
            try {
                if (refundAttemptRepository.existsByIdAndStatusAndFailureReason(
                        view.attemptId(), RefundAttempt.Status.REQUESTED, RefundAttempt.READY_TO_DISPATCH)) {
                    paymentService.dispatchPreparedRefund(view.attemptId());
                    continue;
                }
                // 방금 생긴 미결도 중복 판정에 포함하고 발신 전 원장은 PG 상태로 추정하지 않는다.
                if (refundAttemptRepository.countByPaymentIdAndStatusIn(view.paymentId(), RefundAttempt.UNRESOLVED) > 1) {
                    recordIssue(view, "MULTIPLE_UNRESOLVED_REFUND_ATTEMPTS");
                    log.error("Refund reconciliation skipped for multiple unresolved attempts: paymentId={}", view.paymentId());
                    continue;
                }
                reconcileOne(view);
            } catch (Exception e) {
                // 한 건이 터져도 나머지는 계속 본다.
                log.error("Refund reconciliation failed for one attempt: attemptId={}, merchantUid={}, errorType={}",
                        view.attemptId(), view.merchantUid(), e.getClass().getSimpleName());
            }
        }
    }

    /**
     * 한 건 처리. {@code @Transactional} 을 걸지 <b>않는다</b> — 안에서 부르는
     * {@code paymentService}·{@code refundLedgerService} 가 각자 트랜잭션을 열고,
     * 그 사이에 <b>느린 외부 HTTP 호출</b>이 끼어 있다. 하나로 묶으면 PG 응답을 기다리는 동안
     * 결제 행 잠금을 쥐고 있게 된다.
     */
    void reconcileOne(UnresolvedRefundView view) {
        Long attemptId = view.attemptId();
        Long paymentId = view.paymentId();
        String merchantUid = view.merchantUid();
        Integer requestedAmount = view.requestedAmount();
        String reason = view.reason();
        String cancellationId = view.cancellationId();
        int priorAttempts = view.resolveAttempts();

        PortoneV2PaymentResponse pgPayment;
        try {
            pgPayment = portoneService.getAutomaticPaymentInfo(merchantUid);
        } catch (PortoneService.AutomaticLookupDeferredException deferred) {
            return;
        } catch (Exception e) {
            refundLedgerService.recordResolveAttempt(attemptId);
            log.warn("Refund reconciliation could not read PG state: merchantUid={}, attempts={}",
                    merchantUid, priorAttempts + 1);
            warnIfStuck(attemptId, merchantUid, priorAttempts + 1);
            return;
        }
        refundLedgerService.recordResolveAttempt(attemptId);

        Payment payment = paymentRepository.findById(paymentId).orElse(null);
        if (payment == null) {
            recordIssue(view, "LOCAL_PAYMENT_MISSING");
            log.error("Refund reconciliation cannot find local payment: paymentId={}, merchantUid={}",
                    paymentId, merchantUid);
            warnIfStuck(attemptId, merchantUid, priorAttempts + 1);
            return;
        }
        if (payment.getStatus() != Payment.PaymentStatus.REFUND_PENDING
                && payment.getStatus() != Payment.PaymentStatus.PAID
                && payment.getStatus() != Payment.PaymentStatus.REFUNDED
                && payment.getStatus() != Payment.PaymentStatus.PARTIAL_REFUNDED) {
            recordIssue(view, "LOCAL_PAYMENT_STATUS_" + payment.getStatus());
            log.error("Refund ledger and local payment status disagree: paymentId={}, localStatus={}",
                    paymentId, payment.getStatus());
            return;
        }

        RefundSettlementPolicy.LocalAssessment local = RefundSettlementPolicy.assessLocalState(
                payment.getStatus(), payment.refundedSoFar(), requestedAmount, cancellationId, pgPayment);
        RefundSettlementPolicy.Assessment assessment = local.assessment();
        String pgStatus = pgPayment.getStatus();
        switch (assessment.outcome()) {
            case SUCCEEDED -> {
                boolean accepted = payment.getStatus() == Payment.PaymentStatus.PAID
                        ? paymentService.confirmLedgerBackedRefund(
                                view, local.priorRefundedAmount(), assessment.confirmedAmount(), assessment.cancellationId())
                        : paymentService.confirmPendingRefund(
                                view, local.priorRefundedAmount(), assessment.confirmedAmount(), assessment.cancellationId());
                if (!accepted) {
                    recordIssue(view, "LOCAL_PAYMENT_CHANGED_BEFORE_REFUND_SUCCESS");
                    log.error("Refund success conflicts with current local state: merchantUid={}, detailCode={}",
                            merchantUid, assessment.detailCode());
                    return;
                }
                resolveIssues(paymentId);
                log.info("Refund reconciled as succeeded: merchantUid={}, pgStatus={}, detailCode={}",
                        merchantUid, pgStatus, assessment.detailCode());
            }
            case FAILED -> {
                String note = "PG cancellation is explicitly FAILED";
                boolean accepted = paymentService.revertPendingRefund(
                        view, local.priorRefundedAmount(), assessment.cancellationId(), note);
                if (!accepted) {
                    recordIssue(view, "LOCAL_PAYMENT_CHANGED_BEFORE_REFUND_FAILURE");
                    log.error("Refund failure conflicts with current local state: merchantUid={}, detailCode={}",
                            merchantUid, assessment.detailCode());
                    return;
                }
                resolveIssues(paymentId);
                log.error("Refund reconciled as failed: merchantUid={}, detailCode={}",
                        merchantUid, assessment.detailCode());
            }
            case PENDING -> {
                log.info("Refund still unresolved: merchantUid={}, pgStatus={}, attempts={}, detailCode={}",
                        merchantUid, pgStatus, priorAttempts + 1, assessment.detailCode());
                warnIfStuck(attemptId, merchantUid, priorAttempts + 1);
            }
            case REVIEW_REQUIRED -> {
                recordIssue(view, assessment.detailCode());
                log.error("Refund reconciliation requires manual review: merchantUid={}, pgStatus={}, detailCode={}",
                        merchantUid, pgStatus, assessment.detailCode());
                warnIfStuck(attemptId, merchantUid, priorAttempts + 1);
            }
        }
    }

    private void recordIssue(UnresolvedRefundView view, String detailCode) {
        try {
            reconciliationIssueService.recordIssue(
                    "REFUND:" + view.paymentId(),
                    PaymentReconciliationIssue.IssueType.REFUND_STATE_UNCERTAIN,
                    view.paymentId(),
                    null,
                    view.merchantUid(),
                    detailCode);
        } catch (RuntimeException e) {
            log.error("Refund reconciliation issue could not be persisted: paymentId={}, errorType={}",
                    view.paymentId(), e.getClass().getSimpleName());
        }
    }

    private void resolveIssues(Long paymentId) {
        try {
            reconciliationIssueService.resolveForPayment(paymentId);
        } catch (RuntimeException e) {
            log.error("Refund reconciliation issue could not be resolved: paymentId={}, errorType={}",
                    paymentId, e.getClass().getSimpleName());
        }
    }

    /**
     * 오래 붙잡힌 건은 <b>ERROR 로</b> 남긴다. Grafana 의 ERROR 급증 알림이 이걸 집어 사람을 깨운다 —
     * 조용히 계속 재조회만 하면 "자동으로 처리되고 있다"는 착각을 준다.
     */
    private void warnIfStuck(Long attemptId, String merchantUid, int attempts) {
        if (attempts >= GIVE_UP_AFTER_ATTEMPTS) {
            log.error("Refund stuck unresolved - manual check required: attemptId={}, merchantUid={}, attempts={}",
                    attemptId, merchantUid, attempts);
        }
    }
}
