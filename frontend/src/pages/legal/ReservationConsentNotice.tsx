import { Typography } from 'antd';

export type ReservationNoticeDetails = {
    personalRegistration?: boolean;
    recipient: string;
    purpose: string;
    items: readonly string[];
    retention: string;
    refusal: string;
    sellerAddress: string;
    sellerPhone: string;
    depositAmount: number;
    fullRefundDays: number;
    partialRefundDays: number;
    partialRefundRate: number;
    attendanceRefundEnabled: boolean;
};

type ConsentProps = { details: ReservationNoticeDetails; section?: 'conditions' | 'sharing' };

export default function ReservationConsentNotice({ details, section }: ConsentProps) {
    if (details.personalRegistration) return <div className="reserve-reservation-consent-notice">
        {section !== 'sharing' && <Typography.Paragraph>
            예약금 없이 바로 확정돼요. 이용 시작 전까지 내 예약에서 변경하거나 취소할 수 있어요.
            이용 시간이 끝나면 방문 인증 없이 종료돼요.
        </Typography.Paragraph>}
        {section !== 'conditions' && <>
            <Typography.Paragraph>{details.recipient} {details.purpose}</Typography.Paragraph>
            <Typography.Paragraph>{details.refusal}</Typography.Paragraph>
        </>}
    </div>;
    return <div className="reserve-reservation-consent-notice">
        {section !== 'conditions' && <><ul style={{ paddingLeft: 20 }}>
            {[
                ['제공받는 자', details.recipient],
                ['이용 목적', details.purpose],
                ['제공 항목', details.items.join(' · ')],
                ['보유기간', details.retention],
                ['가게 주소', details.sellerAddress || '가게 안내를 확인해주세요.'],
                ['가게 연락처', details.sellerPhone || '가게 문의를 이용해주세요.'],
            ].map(([label, value]) => <li key={label} style={{ marginBottom: 6 }}><strong>{label}:</strong> {value}</li>)}
        </ul>
        <Typography.Paragraph>{details.refusal}</Typography.Paragraph></>}
        {section !== 'sharing' && <><Typography.Paragraph>예약금: {Number(details.depositAmount).toLocaleString('ko-KR')}원</Typography.Paragraph>
        <Typography.Paragraph>방문 {details.fullRefundDays}일 전까지 전액 환불, 방문 {details.partialRefundDays}일 전까지 {details.partialRefundRate}% 환불 조건입니다. 관련 법령에서 보장하는 권리가 우선합니다.</Typography.Paragraph>
        {details.attendanceRefundEnabled && <Typography.Paragraph>QR 체크인과 이용 완료가 확인되면 보증금 전액의 환불을 요청합니다.</Typography.Paragraph>}</>}
    </div>;
}
