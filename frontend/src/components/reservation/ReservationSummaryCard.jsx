import React from 'react';
import PropTypes from 'prop-types';
import { FileTextOutlined, ClockCircleOutlined } from '../common/icons';
import { Card } from '../common';
import FittedTitle from '../common/FittedTitle';
import IdentityBadges from '../common/IdentityBadges';
import ReservationStatusBadge from './ReservationStatusBadge';
import PaymentCountdown from './PaymentCountdown';
import useReservationPaymentState from '../../hooks/useReservationPaymentState';
import { filterReservationActions, reservationActionNotice } from './reservationActions';
import { formatCurrency, formatTime, getThumbnailUrl } from '../../utils';
import { storeCoverUrl } from '../../utils/storeImages';

export function ReservationSummaryCardLayout({
    itemKey, storeName, imageUrl, onOpenDetail, detailLabel, titleAccessory, verifiedBusiness,
    statusLabel, reference, actions, actionNotice, extraNote, children,
}) {
    const cardActions = React.Children.toArray(actions).map(action => {
        if (!React.isValidElement(action)) return action;
        return React.cloneElement(action, {
            className: [action.props.className, 'reserve-card-action', 'reserve-reservation-card-action']
                .filter(Boolean).join(' '),
        });
    });
    return <Card hoverable className="reserve-reservation-summary-card" data-list-item-id={itemKey}
        actions={cardActions.length > 0 ? cardActions : undefined}>
        <div className="reserve-tap-card reserve-reservation-summary-card-content">
            <Card.Cover src={getThumbnailUrl(storeCoverUrl(imageUrl, 'card'))} fallbackSrc={getThumbnailUrl(imageUrl)} alt="" />
            <div className="reserve-reservation-summary-card-body">
                <div className="reserve-reservation-summary-card-heading">
                    <button type="button" className="reserve-tap-card__trigger reserve-reservation-summary-card-trigger"
                        onClick={onOpenDetail} aria-label={detailLabel}>
                        <strong><FittedTitle badge={verifiedBusiness ? <IdentityBadges verifiedStore /> : null}>{storeName}</FittedTitle></strong>{titleAccessory}
                    </button>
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

export default function ReservationSummaryCard({ reservation, onOpenDetail, actions = [], extraNote, showMemberInfo = false }) {
    const {
        storeName, storeMainImageUrl, depositAmount, depositPaid, status, specialRequest,
        reservationCode, reservationDate, reservationTime, memberName, guestCount,
    } = reservation;
    const unpaid = depositAmount > 0 && !depositPaid && status === 'PENDING';
    const paymentState = useReservationPaymentState(reservation);
    const availableActions = React.Children.toArray(filterReservationActions(actions, paymentState.expired));
    const notice = reservationActionNotice(reservation, paymentState.expired, availableActions.length > 0);
    const actionNotice = notice && (
        <span role="status" className="reserve-reservation-action-notice">
            <ClockCircleOutlined aria-hidden="true" />{notice}
        </span>
    );

    return <ReservationSummaryCardLayout itemKey={'reservation:' + reservation.id} storeName={storeName} imageUrl={storeMainImageUrl} verifiedBusiness={reservation.verifiedBusiness}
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

ReservationSummaryCard.propTypes = {
    reservation: PropTypes.shape({
        storeName: PropTypes.string.isRequired,
        storeMainImageUrl: PropTypes.string,
        depositAmount: PropTypes.number,
        depositPaid: PropTypes.bool,
        status: PropTypes.string.isRequired,
        specialRequest: PropTypes.string,
        personalRegistration: PropTypes.bool,
        personalUseEnded: PropTypes.bool,
        reservationCode: PropTypes.string,
        reservationDate: PropTypes.string,
        reservationTime: PropTypes.string,
        memberName: PropTypes.string,
        guestCount: PropTypes.number,
        allowLatePayment: PropTypes.bool,
        paymentTimeoutMinutes: PropTypes.number,
        paymentDeadline: PropTypes.string,
    }).isRequired,
    onOpenDetail: PropTypes.func.isRequired,
    actions: PropTypes.node,
    extraNote: PropTypes.node,
    showMemberInfo: PropTypes.bool,
};
