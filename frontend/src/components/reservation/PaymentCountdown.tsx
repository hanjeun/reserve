import type { CSSProperties } from 'react';
import type { PaymentInfo } from '../../utils/reservationPayment';
import useReservationPaymentState from '../../hooks/useReservationPaymentState';
import RollingFieldValue from '../common/RollingFieldValue';
import AnimatedContent from '../common/AnimatedContent';

type State = ReturnType<typeof useReservationPaymentState>;
type Appearance = { className?: string; style?: CSSProperties };
type Props = Appearance & { reservation: PaymentInfo; state?: State };

function Countdown({ state, className = '', style }: Appearance & { state: State }) {
    const seconds = state.seconds ?? 0;
    const minutes = String(Math.floor(seconds / 60)).padStart(2, '0');
    const remaining = minutes + ':' + String(seconds % 60).padStart(2, '0');
    const phase = seconds === 0 ? 'expired' : seconds <= 60 ? 'urgent' : 'remaining';
    return <span className={"reserve-payment-countdown " + className} data-state={phase} style={style}
        role="timer" aria-live="off" aria-label={seconds ? '결제 남은 시간 ' + remaining : '결제 기한 지남'}>
        <span className="reserve-payment-countdown-label" aria-hidden="true">결제</span>
        <AnimatedContent as="span" className="reserve-payment-countdown-value" motionKey={phase === 'expired' ? 'expired' : 'remaining'} direction="down" aria-hidden="true">
            {seconds ? <span className="reserve-payment-countdown-digits">
                {[...remaining].map((digit, index) => digit === ':' ? <span key="separator">:</span>
                    : <RollingFieldValue key={remaining.length - index} value={digit} direction="down"
                        digitCount={index === remaining.length - 2 ? 6 : 10}>{digit}</RollingFieldValue>)}
            </span> : '만료'}
        </AnimatedContent>
    </span>;
}

function TimedCountdown({ reservation, ...props }: Props) {
    const state = useReservationPaymentState(reservation);
    return state.deadline == null ? null : <Countdown {...props} state={state} />;
}

/* 마감 표시는 서버 상태를 바꾸거나 추가 조회를 실행하지 않는다. */
export default function PaymentCountdown({ reservation, state, ...props }: Props) {
    return state ? state.deadline == null ? null : <Countdown {...props} state={state} />
        : <TimedCountdown {...props} reservation={reservation} />;
}
