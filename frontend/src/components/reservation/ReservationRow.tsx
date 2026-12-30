import type { CSSProperties, ReactNode } from 'react';
import type { Reservation } from '../../services/reservationService';
import { Typography } from 'antd';
import Tooltip from '../common/Tooltip';
import { FileTextOutlined, NumberOutlined, UserOutlined, TeamOutlined, CalendarOutlined, ClockCircleOutlined } from '../common/icons';
import ReservationStatusBadge from './ReservationStatusBadge';
import PaymentCountdown from './PaymentCountdown';
import useReservationPaymentState from '../../hooks/useReservationPaymentState';
import { filterReservationActions, reservationActionNotice } from './reservationActions';
import { formatCurrency, formatTime, getThumbnailUrl } from '../../utils';
import { storeCoverUrl } from '../../utils/storeImages';
import { colors, fontSize, fontWeight } from '../../styles/tokens';
import useWideCard from '../../hooks/useWideCard';
import LoadingImage from '../common/LoadingImage';
import { ReservationStorePhoto, ReservationStoreTitle } from './ReservationStore';
import IdentityBadges from '../common/IdentityBadges';

const { Text } = Typography;

type Props = { reservation: Reservation; onOpenDetail: () => void; renderActions?: (wide: boolean) => ReactNode;
    extraNote?: ReactNode; showMemberInfo?: boolean };
type RowLayoutProps = {
    itemKey: string; storeName: string; storePublicId?: string | null; imageUrl?: string | null; onOpenDetail: () => void; detailLabel: string; isWide: boolean;
    titleAccessory?: ReactNode; verifiedBusiness?: boolean; statusLabel: ReactNode; reference: ReactNode; summary?: ReactNode;
    metadata?: ReactNode; tools?: ReactNode; extraNote?: ReactNode;
};

/** 상세 진입과 상태·실행 도구를 분리해 터치 영역과 눌림 효과가 겹치지 않게 한다. */
export function ReservationRowLayout({
    itemKey, storeName, storePublicId, imageUrl, onOpenDetail, detailLabel, isWide,
    titleAccessory, verifiedBusiness, statusLabel, reference, summary, metadata, tools, extraNote,
}: RowLayoutProps) {
    const originalImage = getThumbnailUrl(imageUrl);
    const compactImage = getThumbnailUrl(storeCoverUrl(imageUrl, 'compact'));
    return (
        <div className={summary ? 'reserve-reservation-row reserve-reservation-row--priced' : 'reserve-reservation-row'}
            style={styles.row} data-list-item-id={itemKey}>
            <div className="reserve-reservation-row-main">
                <div className="reserve-reservation-row-lead">
                    <span className="reserve-reservation-row-detail-content">
                        <ReservationStorePhoto imageUrl={imageUrl} storeName={storeName}>
                            <LoadingImage src={compactImage} alt="" loading="lazy" decoding="async" onError={event => {
                                const image = event.currentTarget;
                                if (image.getAttribute('src') === compactImage && compactImage !== originalImage) image.src = originalImage;
                            }} />
                        </ReservationStorePhoto>
                        <span className="reserve-reservation-row-copy">
                            <span style={isWide ? styles.line1Wide : styles.line1}>
                                <Text strong style={isWide ? styles.storeNameWide : styles.storeName}>
                                    <ReservationStoreTitle storeName={storeName} storePublicId={storePublicId} verifiedBusiness={verifiedBusiness} />
                                </Text>
                                {titleAccessory}
                            </span>
                            <button type="button" className="reserve-reservation-row-detail" onClick={onOpenDetail} aria-label={detailLabel}>
                                <span style={styles.metaLine}>
                                    {isWide && <NumberOutlined style={styles.metaIcon} />}
                                    <span style={styles.ellipsis}>{reference}</span>
                                </span>
                                <span className="reserve-reservation-row-meta" style={styles.metaLine}>{metadata}</span>
                            </button>
                        </span>
                    </span>
                </div>
                <div className="reserve-reservation-row-side">
                    {statusLabel}
                    {summary}
                    {tools && <div className="reserve-reservation-actions reserve-list-row-actions">{tools}</div>}
                </div>
            </div>
            {extraNote && <div className="reserve-reservation-row-note" style={styles.noteRow}>{extraNote}</div>}
        </div>
    );
}

const ReservationRow = ({ reservation, onOpenDetail, renderActions, extraNote, showMemberInfo = false }: Props) => {
    const isWide = useWideCard();
    const {
        storeName, storeMainImageUrl, depositAmount, depositPaid, status, specialRequest,
        reservationCode, reservationDate, reservationTime, memberName, guestCount,
    } = reservation;
    const unpaid = (depositAmount ?? 0) > 0 && !depositPaid && status === 'PENDING';
    const paymentState = useReservationPaymentState(reservation);
    const actions = filterReservationActions(renderActions?.(isWide), paymentState.expired);
    const hasActions = actions != null && (!Array.isArray(actions) || actions.length > 0);
    const notice = reservationActionNotice(reservation, paymentState.expired, hasActions);
    return <ReservationRowLayout itemKey={'reservation:' + reservation.id} storeName={storeName} imageUrl={storeMainImageUrl} verifiedBusiness={reservation.verifiedBusiness}
        storePublicId={reservation.storePublicId}
        onOpenDetail={onOpenDetail} detailLabel={storeName + ' 예약 상세 보기'} isWide={isWide}
        titleAccessory={specialRequest && <Tooltip title={reservation.personalRegistration ? '메모 있음' : '요청사항 있음 — 눌러서 확인'}><FileTextOutlined style={styles.requestIcon} /></Tooltip>}
        statusLabel={<ReservationStatusBadge status={status} unpaid={unpaid} reservation={reservation} />}
        reference={reservationCode || '눌러서 상세 보기'}
        summary={<span style={styles.priceGroup}>
            <PaymentCountdown reservation={reservation} state={paymentState} style={styles.timeout} />
            <Text strong style={styles.price}>{formatCurrency(depositAmount)}</Text>
        </span>}
        metadata={<>
            {showMemberInfo && isWide && <>
                <UserOutlined style={styles.metaIcon} />
                <span className="reserve-identity-name">
                    <span style={styles.ellipsis}>{reservation.personalInfoHidden ? '조회 기간 만료' : memberName}</span>
                    {memberName && !reservation.personalInfoHidden && <IdentityBadges badges={reservation.memberBadges} />}
                </span>
                <span style={styles.dot}>·</span>
                <TeamOutlined style={styles.metaIcon} />
                <span style={styles.fixedText}>{guestCount}명</span>
                <span style={styles.dot}>·</span>
            </>}
            {isWide && <CalendarOutlined style={styles.metaIcon} />}
            <span style={styles.ellipsis}>{reservationDate}</span>
            <span style={styles.dot}>·</span>
            {isWide && <ClockCircleOutlined style={styles.metaIcon} />}
            <span style={styles.fixedText}>{formatTime(reservationTime)}</span>
        </>}
        tools={(hasActions || notice) ? <>
            {notice && <span role="status" className="reserve-reservation-action-notice"><ClockCircleOutlined aria-hidden="true" />{notice}</span>}
            {actions}
        </> : null}
        extraNote={extraNote} />;
};

const shrinkable: CSSProperties = { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' };

const styles = {
    row: { display: 'flex', flexDirection: 'column', gap: 8 },
    line1: { display: 'flex', alignItems: 'center', gap: 6, minWidth: 0, minHeight: 18 },
    line1Wide: { display: 'flex', alignItems: 'center', gap: 6, minWidth: 0, minHeight: 20 },
    storeName:     { fontSize: fontSize.base, lineHeight: 1, color: colors.text.primary, ...shrinkable },
    storeNameWide: { fontSize: fontSize.lg, lineHeight: 1, color: colors.text.primary, fontWeight: fontWeight.semibold, ...shrinkable },
    requestIcon:   { fontSize: 12, color: colors.text.tertiary, flexShrink: 0 },

    // 말줄임은 flex 컨테이너가 아닌 내부 블록 요소에 적용한다.

    metaLine: { minHeight: 16, minWidth: 0, display: 'inline-flex', alignItems: 'center', gap: 'var(--reserve-reservation-meta-gap, 4px)',
                fontSize: `var(--reserve-reservation-meta-font, ${fontSize.sm})`, lineHeight: 1, color: colors.text.secondary, overflow: 'hidden' },
    metaIcon: { fontSize: 12, color: colors.text.tertiary, flexShrink: 0 },
    dot:      { color: colors.text.tertiary, fontSize: fontSize.xs, flexShrink: 0 },
    // 폭이 모자라면 이 요소가 줄어들며 …이 붙는다(날짜·예약번호·예약자명)
    ellipsis:  { display: 'block', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
    // 시간·인원은 짧고 정보 가치가 높아 끝까지 유지한다
    fixedText: { flexShrink: 0, whiteSpace: 'nowrap' },

    // 오른쪽 요소들 — 절대 줄어들지 않는다(줄어드는 건 왼쪽뿐)
    priceGroup: { display: 'inline-flex', alignItems: 'baseline', gap: 6, flexShrink: 0 },
    price:      { fontSize: fontSize.base, lineHeight: 1, color: colors.text.primary, whiteSpace: 'nowrap' },
    timeout:    { fontSize: fontSize.xs, lineHeight: 1, whiteSpace: 'nowrap' },
    noteRow: { display: 'flex', justifyContent: 'flex-end', paddingBottom: 'var(--reserve-reservation-row-padding)' },
} satisfies Record<string, CSSProperties>;

export default ReservationRow;
