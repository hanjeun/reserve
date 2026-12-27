import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import PropTypes from 'prop-types';
import paymentResultService from '../../services/paymentResultService';
import paymentService from '../../services/paymentService';
import { formatCurrency } from '../../utils';
import DataState from '../common/DataState';
import ReservationReceiptDownload from '../payment/ReservationReceiptDownload';
import { memberTaskCurrent } from './assistantMemberActions';
import AssistantReservationSkeleton from './AssistantReservationSkeleton';

const labels = {
    READY: '결제 대기', PAID: '결제 완료', CANCELLED: '결제 취소', FAILED: '결제 실패',
    REFUNDED: '환불 완료', PARTIAL_REFUNDED: '부분 환불 완료', REFUND_PENDING: '환불 확인 중',
};
const amount = value => Number.isSafeInteger(value) && value >= 0;

// 서버의 기존 결제 기록과 환불 예상액만 읽어요. 결제 재시도·검증은 원 화면에서 처리해요.
async function readPayment(scope, row, signal) {
    const current = () => !signal.aborted && memberTaskCurrent(scope);
    if (!current()) throw new Error('확인 시간이 지났어요.');
    const detail = await paymentResultService.getReservationStatus(row.id);
    if (!current() || detail?.type !== 'reservation' || detail.reservation?.id !== row.id
        || typeof detail.merchantUid !== 'string' || !detail.merchantUid.trim() || detail.merchantUid.length > 255
        || !Object.hasOwn(labels, detail.status) || !amount(detail.amount)) {
        throw new Error('결제 정보를 확인할 수 없어요.');
    }
    const result = {
        status: detail.status, amount: detail.amount, refunded: detail.refundedAmount,
        merchantUid: detail.merchantUid, code: detail.reservation.reservationCode,
    };
    if (detail.status === 'PAID' && row.depositPaid === true && ['PENDING', 'CONFIRMED', 'UNCONFIRMED'].includes(row.status)) {
        const preview = await paymentService.getRefundPreview(row.id).catch(() => null);
        if (!current()) throw new Error('확인 시간이 지났어요.');
        result.expected = amount(preview?.refundAmount) && preview.refundAmount <= detail.amount ? preview.refundAmount : null;
    }
    return result;
}

export default function AssistantMemberPayment({ scope, row }) {
    const { memberId, revision, onNavigate } = scope;
    const query = useQuery({
        queryKey: ['assistant', memberId, revision, 'payment', row.id, row.status, row.depositPaid],
        queryFn: ({ signal }) => readPayment(scope, row, signal),
        retry: false, gcTime: 0, staleTime: 0, refetchOnReconnect: false,
    });
    if (query.isPending) return <AssistantReservationSkeleton compact label="결제 상태 확인 중" />;
    const detail = query.data;
    if (query.error || !detail) return <DataState compact state="error" subject="결제 정보" error={query.error} onRetry={query.refetch} />;
    return <>
        <span>{labels[detail.status]} · {formatCurrency(detail.amount)}</span>
        {amount(detail.refunded) && detail.refunded > 0 && detail.refunded <= detail.amount
            && <span>환불 금액 {formatCurrency(detail.refunded)}</span>}
        {detail.expected !== undefined && <span>{detail.expected === null
            ? '환불 예상액은 내 예약에서 다시 확인해 주세요.' : '지금 취소 시 환불 예상액 ' + formatCurrency(detail.expected)}</span>}
        <div className="reserve-messenger-ai-preference-actions">
            <Link className="reserve-text-link" to={'/payment/result?reservation_id=' + row.id} onClick={onNavigate}>결제 상세 보기</Link>
            {['PAID', 'REFUNDED', 'PARTIAL_REFUNDED', 'REFUND_PENDING'].includes(detail.status)
                && <ReservationReceiptDownload merchantUid={detail.merchantUid} reservationCode={detail.code} />}
        </div>
    </>;
}

AssistantMemberPayment.propTypes = {
    scope: PropTypes.object.isRequired,
    row: PropTypes.object.isRequired,
};
