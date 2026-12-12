import PropTypes from 'prop-types';
import { useQuery } from '@tanstack/react-query';
import { Button, FormModal } from '../common';
import { CalendarOutlined, CreditCardOutlined, DollarOutlined, FileTextOutlined } from '../common/icons';
import DetailInfoRows from '../common/DetailInfoRows';
import { ModalActionGroup } from '../common/ModalActions';
import UnderlinedTextButton from '../common/UnderlinedTextButton';
import PaymentReceiptLink from '../payment/PaymentReceiptLink';
import memberService from '../../services/memberService';
import useAuthStore from '../../store/useAuthStore';
import { formatCurrency } from '../../utils';
import { paymentBrandLabel } from '../../utils/paymentMethods';
import { paymentReceiptHref } from '../../utils/paymentReceipt';

const paymentDate = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Asia/Seoul' });

export default function PlanPaymentDetails({ open, onClose, payment, proUntil }) {
    const memberId = useAuthStore(state => state.user?.id);
    const revision = useAuthStore(state => state.sessionRevision);
    const receipt = useQuery({
        queryKey: ['member-plan-test-receipt', memberId, revision, payment.merchantUid],
        queryFn: ({ signal }) => memberService.getTestPlanReceipt(payment.merchantUid, signal),
        enabled: false,
        retry: false,
    });
    const href = receipt.isSuccess && paymentReceiptHref(receipt.data?.receiptUrl);
    const receiptAction = <UnderlinedTextButton disabled={memberId == null || receipt.isFetching}
        onClick={() => void receipt.refetch()}>
        {receipt.isFetching ? '영수증 확인 중' : receipt.isError ? '영수증 다시 확인' : '영수증 확인'}
    </UnderlinedTextButton>;

    return <FormModal title="프로 결제 완료" open={open} onClose={onClose} mobileSize="content"
        footer={<ModalActionGroup><Button variant="primary" size="sm" onClick={onClose}>확인</Button></ModalActionGroup>}>
        <DetailInfoRows rows={[
            { Icon: FileTextOutlined, label: '상품', value: 'RESERVE 프로 1개월 · TEST' },
            { Icon: CreditCardOutlined, label: '결제 수단', value: paymentBrandLabel(payment.brand) },
            { Icon: DollarOutlined, label: '결제 금액', value: formatCurrency(payment.amount), highlight: true },
            { Icon: CalendarOutlined, label: '승인 일시', value: paymentDate.format(new Date(payment.approvedAt)) },
            ...(proUntil ? [{ Icon: CalendarOutlined, label: '이용 종료일', value: paymentDate.format(new Date(proUntil)) }] : []),
            { Icon: FileTextOutlined, label: '영수증', value: href ? <PaymentReceiptLink href={href} />
                : receipt.isSuccess ? '이 결제는 영수증을 제공하지 않아요.' : receiptAction },
        ]} />
        {receipt.isError && <p role="alert" className="reserve-field-error">영수증을 확인하지 못했어요.</p>}
    </FormModal>;
}

PlanPaymentDetails.propTypes = { open: PropTypes.bool.isRequired, onClose: PropTypes.func.isRequired,
    payment: PropTypes.shape({ merchantUid: PropTypes.string.isRequired, brand: PropTypes.string.isRequired,
        amount: PropTypes.number.isRequired, approvedAt: PropTypes.string.isRequired }).isRequired, proUntil: PropTypes.string };
