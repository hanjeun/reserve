import { useEffect, useRef } from 'react';
import PropTypes from 'prop-types';
import dayjs from 'dayjs';
import Button from '../common/Button';
import RollingFieldValue from '../common/RollingFieldValue';
import { useDeadlineSeconds } from '../../hooks/useReservationPaymentState';
import { bookingOpeningDeadline } from '../../utils/bookingOpening';

const twoDigits = number => String(number).padStart(2, '0');
const openingShape = PropTypes.shape({ opensAt: PropTypes.string, from: PropTypes.string, to: PropTypes.string, serverTime: PropTypes.number });

function useBookingClock(opening, observedAt, onOpen) {
    const deadline = bookingOpeningDeadline(opening, observedAt);
    const seconds = useDeadlineSeconds(deadline);
    const waiting = useRef(null);
    useEffect(() => {
        if (seconds > 0) waiting.current = deadline;
        else {
            if (seconds === 0 && waiting.current === deadline) onOpen?.();
            waiting.current = null;
        }
    }, [deadline, onOpen, seconds]);
    return seconds;
}

function OpeningDigits({ seconds }) {
    const days = Math.floor(seconds / 86400);
    const time = `${twoDigits(Math.floor(seconds / 3600) % 24)}:${twoDigits(Math.floor(seconds / 60) % 60)}:${twoDigits(seconds % 60)}`;
    return <span className="reserve-booking-opening-time" role="timer" aria-live="off"
            aria-label={`예약 오픈까지 ${days ? `${days}일 ` : ''}${time}`}>
            {days > 0 && <span aria-hidden="true">{[...String(days)].map((digit, index, digits) =>
                <RollingFieldValue key={digits.length - index} value={digit} direction="up" digitTrend="down" digitCount={10}>{digit}</RollingFieldValue>)}일&nbsp;</span>}
            {[...time].map((digit, index) => digit === ':' ? <span key={index} aria-hidden="true">:</span>
                : <RollingFieldValue key={index} value={digit} direction="up" digitTrend="down"
                    digitCount={index < 2 ? undefined : index === 3 || index === 6 ? 6 : 10}>{digit}</RollingFieldValue>)}
    </span>;
}

OpeningDigits.propTypes = { seconds: PropTypes.number.isRequired };

export default function BookingOpeningNotice({ opening, observedAt, onOpen, compact = false, showCountdown = true }) {
    const seconds = useBookingClock(opening, observedAt, onOpen);
    if (!(seconds > 0)) return null;
    if (compact) return <span className="reserve-booking-opening-compact">
        <span aria-hidden="true">오픈</span><OpeningDigits seconds={seconds} />
    </span>;
    return <div className="reserve-booking-opening">
        <span>{dayjs(opening.opensAt).format('M월 D일 HH:mm')} 예약 오픈</span>
        {showCountdown && <OpeningDigits seconds={seconds} />}
        <span className="reserve-booking-opening-dates">방문일 {opening.from} ~ {opening.to}</span>
    </div>;
}

BookingOpeningNotice.propTypes = {
    opening: openingShape.isRequired,
    observedAt: PropTypes.number,
    onOpen: PropTypes.func,
    compact: PropTypes.bool,
    showCountdown: PropTypes.bool,
};

export function BookingOpeningSubmit({ opening, observedAt, onOpen, visitDate, editing, children, disabled, ...props }) {
    const seconds = useBookingClock(opening, observedAt, onOpen);
    const waiting = !editing && seconds > 0 && (!visitDate || visitDate >= opening.from && visitDate <= opening.to);
    return <Button {...props} disabled={disabled || waiting}>{waiting
        ? <span className="reserve-booking-opening-button"><span>예약 오픈까지</span><OpeningDigits seconds={seconds} /></span>
        : children}</Button>;
}

BookingOpeningSubmit.propTypes = {
    opening: openingShape,
    observedAt: PropTypes.number,
    onOpen: PropTypes.func,
    visitDate: PropTypes.string,
    editing: PropTypes.bool,
    children: PropTypes.node,
    disabled: PropTypes.bool,
};
