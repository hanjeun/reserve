import type { ReactNode } from 'react';
import type { Reservation, ReservationStatus } from '../../services/reservationService';
import { RESERVATION_STATUS_LABELS } from '../../constants';
import { colors, fontSize, fontWeight } from '../../styles/tokens';

/**
 * 예약 상태 - 동그란 뱃지 제거, 텍스트 컬러만으로 표현
 */
const STATUS_STYLE = {
    PENDING:   { color: colors.warning.main   },
    CONFIRMED: { color: colors.primary.main   },
    REJECTED:  { color: colors.error.main     },
    CANCELLED: { color: colors.text.tertiary  },
    COMPLETED: { color: colors.success.main   },
    NO_SHOW:   { color: colors.text.tertiary  },
    // 확정(파랑)과 달라야 한다 — 사장님이 처리해야 할 건이라 눈에 걸려야 하고,
    // 대기(주황)와도 성격이 비슷하다("네가 할 일이 남았다").
    UNCONFIRMED: { color: colors.warning.main },
} satisfies Record<ReservationStatus, { color: string }>;
type BadgeProps = { status: ReservationStatus; unpaid?: boolean; reservation?: Pick<Reservation, 'personalRegistration' | 'personalUseEnded'> };

/**
 * `unpaid` — 예약금이 있는데 아직 결제되지 않은 건.
 * 별도 줄로 빼면 오른쪽 컬럼이 한 줄 더 길어져 스켈레톤·카드 높이가 어긋나므로
 * 상태 라벨 뒤에 괄호로 붙인다("승인 대기 (미결제)").
 */
export function ReservationStatusText({ color, children }: { color: string; children: ReactNode }) {
    return (
        <span style={{
            color,
            fontSize: fontSize.sm,
            fontWeight: fontWeight.semibold,
            whiteSpace: 'nowrap',
            // ReservationRow가 줄 높이를 15px로 고정하므로 기본 line-height(1.5714=20.4)를 눌러둔다.
            lineHeight: 1,
        }}>
            {/*
             * 알 수 없는 상태도 enum 원문을 노출하지 않고 사용자용 대체 문구를 사용한다.
             */}
            {children}
        </span>
    );
}

const ReservationStatusBadge = ({ status, unpaid = false, reservation }: BadgeProps) => {
    if (status === 'UNCONFIRMED' && reservation?.personalRegistration) {
        return <ReservationStatusText color={reservation.personalUseEnded ? colors.text.tertiary : colors.primary.main}>
            {reservation.personalUseEnded ? '이용 종료' : '이용 시간'}
        </ReservationStatusText>;
    }
    const style = STATUS_STYLE[status] ?? STATUS_STYLE.PENDING;
    return <ReservationStatusText color={style.color}>
        {RESERVATION_STATUS_LABELS[status] ?? '기타'}
        {unpaid && ' (미결제)'}
    </ReservationStatusText>;
};

export default ReservationStatusBadge;
