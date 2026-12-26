import PropTypes from 'prop-types';
import TextLink from '../common/TextLink';
import { isKakaoTestReceipt } from '../../utils/paymentReceipt';

export default function PaymentReceiptLink({ href }: { href: string }) {
    if (isKakaoTestReceipt(href)) {
        return <div role="status">
            카카오페이 테스트 결제는 전표가 열리지 않을 수 있어요. 이 화면에서 결제 내역을 확인해 주세요.{' '}
            <TextLink href={href} target="_blank" rel="noopener noreferrer">카카오페이 테스트 페이지</TextLink>
        </div>;
    }
    return <TextLink href={href} target="_blank" rel="noopener noreferrer">영수증 보기</TextLink>;
}

PaymentReceiptLink.propTypes = { href: PropTypes.string.isRequired };
