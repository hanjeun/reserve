package kr.it.reserve.reservation.service;

import kr.it.reserve.global.common.ServiceTime;
import kr.it.reserve.global.error.ReservationException;
import kr.it.reserve.reservation.entity.Reservation;
import org.springframework.http.HttpStatus;

/** 목록 숨김과 휴지통 복구도 진행 중 예약의 정원을 바꾸지 않도록 해요. */
public final class ReservationRemovalPolicy {
    private ReservationRemovalPolicy() { }

    // 개인 공간의 이용 시간 종료는 방문 인증이나 리뷰 권한을 만들지 않는다.
    public static boolean personalUseEnded(Reservation reservation) {
        return reservation.getStatus() == Reservation.ReservationStatus.UNCONFIRMED
                && reservation.getStore() != null && reservation.getStore().isPersonalRegistration()
                && Boolean.TRUE.equals(reservation.getAutoCompletionEnabled())
                && Boolean.FALSE.equals(reservation.getDepositPaid())
                && Integer.valueOf(0).equals(reservation.getDepositAmount())
                && reservation.getUsageEndsAt() != null && !reservation.getUsageEndsAt().isAfter(ServiceTime.now());
    }

    public static boolean finished(Reservation reservation) {
        return reservation != null && reservation.getStatus() != null && switch (reservation.getStatus()) {
            case COMPLETED, CANCELLED, REJECTED, NO_SHOW -> true;
            case UNCONFIRMED -> personalUseEnded(reservation);
            default -> false;
        };
    }

    public static void requireFinished(Reservation reservation) {
        if (!finished(reservation)) throw new ReservationException(
                "완료·취소·거절·노쇼 상태의 예약만 목록에서 삭제하거나 복구할 수 있어요.", HttpStatus.BAD_REQUEST);
    }
}
