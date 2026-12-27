import type { MouseEventHandler } from 'react';
import { href, Link } from 'react-router-dom';
import type { AiReservationSummary } from '../../api/localAiResponse';
import { RESERVATION_STATUS_LABELS } from '../../constants/status';

const statusLabels: Readonly<Record<string, string | undefined>> = RESERVATION_STATUS_LABELS;

export default function AssistantReservationResults({ reservations, onNavigate }: {
    reservations?: AiReservationSummary[];
    onNavigate: MouseEventHandler<HTMLAnchorElement>;
}) {
    'use memo';
    if (!reservations?.length) return null;
    return <>
        <ul className="reserve-messenger-ai-reservations">
            {reservations.map((booking, index) => <li key={index}>
                <strong>{booking.storeName}</strong>
                <span>{booking.date} · {booking.time} · {Object.hasOwn(statusLabels, booking.status) ? statusLabels[booking.status] : '상태 확인 필요'}</span>
            </li>)}
        </ul>
        <Link to={href('/my-reservations')} className="reserve-text-link" onClick={onNavigate}>내 예약에서 보기</Link>
    </>;
}
