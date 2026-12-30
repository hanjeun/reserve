import React, { type ReactNode } from 'react';
import type { Reservation } from '../../services/reservationService';
import { FileTextOutlined, ClockCircleOutlined } from '../common/icons';
import { Card } from '../common';
import { ReservationStorePhoto, ReservationStoreTitle } from './ReservationStore';
import IdentityBadges from '../common/IdentityBadges';
import ReservationStatusBadge from './ReservationStatusBadge';
import PaymentCountdown from './PaymentCountdown';
import useReservationPaymentState from '../../hooks/useReservationPaymentState';
import { filterReservationActions, reservationActionNotice } from './reservationActions';
import { formatCurrency, formatTime, getThumbnailUrl } from '../../utils';
import { storeCoverUrl } from '../../utils/storeImages';

type Props = { reservation: Reservation; onOpenDetail: () => void; actions?: ReactNode; extraNote?: ReactNode; showMemberInfo?: boolean };
type LayoutProps = Omit<Props, 'reservation' | 'showMemberInfo'> & {
    itemKey: string; storeName: string; storePublicId?: string | null; imageUrl?: string | null; detailLabel: string; verifiedBusiness?: boolean;
    titleAccessory?: ReactNode; statusLabel: ReactNode; reference: ReactNode; actionNotice?: ReactNode; children: ReactNode;
};

export function ReservationSummaryCardLayout({
    itemKey, storeName, storePublicId, imageUrl, onOpenDetail, detailLabel, titleAccessory, verifiedBusiness,
    statusLabel, reference, actions, actionNotice, extraNote, children,
}: LayoutProps) {
    const cardActions = React.Children.toArray(actions).map(action => {
        if (!React.isValidElement<{ className?: string }>(action)) return action;
        return React.cloneElement(action, {
            className: [action.props.className, 'reserve-card-action', 'reserve-reservation-card-action']
                .filter(Boolean).join(' '),
        });
    });
    return <Card hoverable className="reserve-reservation-summary-card" data-list-item-id={itemKey}
        actions={cardActions.length > 0 ? cardActions : undefined}>
        <div className="reserve-tap-card reserve-reservation-summary-card-content">
            <ReservationStorePhoto imageUrl={imageUrl} storeName={storeName} card>
                <Card.Cover src={getThumbnailUrl(storeCoverUrl(imageUrl, 'card'))} fallbackSrc={getThumbnailUrl(imageUrl)} alt="" />
            </ReservationStorePhoto>
            <div className="reserve-reservation-summary-card-body">
                <div className="reserve-reservation-summary-card-heading">
                    <div className="reserve-reservation-summary-card-trigger">
                        <strong><ReservationStoreTitle storeName={storeName} storePublicId={storePublicId} verifiedBusiness={verifiedBusiness} /></strong>
                        {titleAccessory}
                        <button type="button" className="reserve-tap-card__trigger reserve-booking-card-detail"
                            onClick={onOpenDetail} aria-label={detailLabel} />
                    </div>
                    {statusLabel}
                </div>
                <div className="reserve-reservation-summary-card-details">
                    <span className="reserve-reservation-summary-card-code">{reference}</span>
                    {children}
                </div>
                {actionNotice && <div className="reserve-reservation-summary-card-note">{actionNotice}</div>}
                {extraNote && <div className="reserve-reservation-summary-card-note">{extraNote}</div>}
            </div>
        </div>
    </Card>;
}

export default function ReservationSummaryCard({ reservation, onOpenDetail, actions = [], extraNote, showMemberInfo = false }: Props) {
    const {
        storeName, storeMainImageUrl, depositAmount, depositPaid, status, specialRequest,
        reservationCode, reservationDate, reservationTime, memberName, guestCount,
    } = reservation;
    const unpaid = (depositAmount ?? 0) > 0 && !depositPaid && status === 'PENDING';
    const paymentState = useReservationPaymentState(reservation);
    const availableActions = React.Children.toArray(filterReservationActions(actions, paymentState.expired));
    const notice = reservationActionNotice(reservation, paymentState.expired, availableActions.length > 0);
    const actionNotice = notice && (
        <span role="status" className="reserve-reservation-action-notice">
            <ClockCircleOutlined aria-hidden="true" />{notice}
        </span>
    );

    return <ReservationSummaryCardLayout itemKey={'reservation:' + reservation.id} storeName={storeName} imageUrl={storeMainImageUrl} verifiedBusiness={reservation.verifiedBusiness}
        storePublicId={reservation.storePublicId}
        onOpenDetail={onOpenDetail} detailLabel={storeName + ' 예약 상세 보기'}
        titleAccessory={specialRequest && <FileTextOutlined className="reserve-reservation-summary-card-request" title={reservation.personalRegistration ? '메모 있음' : '요청사항 있음'} />}
        statusLabel={<ReservationStatusBadge status={status} unpaid={unpaid} reservation={reservation} />} reference={reservationCode || '예약번호 없음'}
        actions={availableActions} extraNote={extraNote} actionNotice={paymentState.expired ? null : actionNotice}>
        <div className="reserve-reservation-summary-card-meta reserve-reservation-summary-card-party">
            {showMemberInfo && (memberName || reservation.personalInfoHidden) && <>
                <span className="reserve-identity-name">
                    <span className="reserve-reservation-summary-card-member">{reservation.personalInfoHidden ? '조회 기간 만료' : memberName}</span>
                    {!reservation.personalInfoHidden && <IdentityBadges badges={reservation.memberBadges} />}
                </span><span aria-hidden="true">·</span>
            </>}
            <span>{guestCount}명</span>
        </div>
        <div className="reserve-reservation-summary-card-meta">
            <span>{reservationDate}</span><span aria-hidden="true">·</span><span>{formatTime(reservationTime)}</span>
        </div>
        <span className="reserve-reservation-summary-card-price-group">
            <PaymentCountdown reservation={reservation} state={paymentState} className="reserve-reservation-summary-card-timeout" />
            <strong className="reserve-reservation-summary-card-price">{formatCurrency(depositAmount)}</strong>
        </span>
        {paymentState.expired && actionNotice && (
            <div className="reserve-reservation-summary-card-note reserve-reservation-summary-card-payment-note">{actionNotice}</div>
        )}
    </ReservationSummaryCardLayout>;
}
