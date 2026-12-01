package kr.it.reserve.reservation.scheduler;

import kr.it.reserve.payment.service.PaymentService;
import kr.it.reserve.payment.service.RefundDispatchService;
import kr.it.reserve.reservation.entity.Reservation;
import kr.it.reserve.reservation.repository.ReservationRepository;
import kr.it.reserve.reservation.service.ReservationUpdates;
import lombok.RequiredArgsConstructor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.LocalDateTime;

/** 시간 경과 결정·환불 의도는 한 예약씩 커밋한다. 한 건의 실패가 배치 전체를 롤백하지 않는다. */
@Service
@RequiredArgsConstructor
public class ReservationElapsedProcessor {
    private final PaymentService payments;
    private final RefundDispatchService dispatch;
    private final ReservationRepository reservations;
    private final PlatformTransactionManager transactions;
    @Autowired(required = false)
    private ReservationUpdates updates;

    @Transactional(propagation = Propagation.NEVER)
    public Result processOne(Long reservationId, LocalDateTime now) {
        Reservation snapshot = reservations.findById(reservationId).orElse(null);
        if (!isElapsed(snapshot, now)) return Result.SKIPPED;
        var observation = needsPaymentCheck(snapshot) ? payments.observeBeforeReservationExpiry(reservationId) : null;
        return new TransactionTemplate(transactions).execute(ignored -> apply(reservationId, now, observation));
    }

    private Result apply(Long reservationId, LocalDateTime now, PaymentService.ExpiryPaymentObservation observation) {
        Reservation reservation = payments.lockReservationPayments(reservationId);
        if (!isElapsed(reservation, now)) return Result.SKIPPED;
        if (needsPaymentCheck(reservation)) {
            // 관측 뒤 새 주문이나 결제 충돌이 생기면 예약과 환불 원장을 함께 보존한다.
            if (observation == null || payments.applyLockedExpiryPaymentObservation(reservation, observation)
                    == PaymentService.ExpiryPaymentDecision.UNCERTAIN) return Result.DEFERRED;
        }
        Result result;
        if (reservation.getStatus() == Reservation.ReservationStatus.PENDING) {
            reservation.setStatus(Reservation.ReservationStatus.CANCELLED);
            reservation.setCancellationActor(Reservation.CancellationActor.SYSTEM);
            reservation.setCancelReason("예약 시간이 지나도록 승인되지 않아 자동 취소됐어요.");
            if (Boolean.TRUE.equals(reservation.getDepositPaid())) {
                dispatch.afterCommit(payments.prepareFullRefundByStoreDecision(
                        reservationId, "예약 시간 경과 - 미승인 자동 취소 전액 환불"));
            }
            result = Result.CANCELLED;
        } else {
            reservation.setStatus(Reservation.ReservationStatus.UNCONFIRMED);
            result = Result.UNCONFIRMED;
        }
        if (updates != null) {
            if (result == Result.CANCELLED) updates.cancelled(reservation);
            else updates.updated(reservation);
        }
        return result;
    }

    private static boolean needsPaymentCheck(Reservation reservation) {
        return reservation.getStatus() == Reservation.ReservationStatus.PENDING && !Boolean.TRUE.equals(reservation.getDepositPaid());
    }

    private static boolean isElapsed(Reservation reservation, LocalDateTime now) {
        return reservation != null && reservation.getDeletedAt() == null && reservation.getCheckedInAt() == null
                && (reservation.getStatus() == Reservation.ReservationStatus.PENDING
                    || reservation.getStatus() == Reservation.ReservationStatus.CONFIRMED)
                && LocalDateTime.of(reservation.getReservationDate(), reservation.getReservationTime()).isBefore(now);
    }

    public enum Result { CANCELLED, UNCONFIRMED, DEFERRED, SKIPPED }
}
