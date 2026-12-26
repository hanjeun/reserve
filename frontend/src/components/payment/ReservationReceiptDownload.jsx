import { useLayoutEffect, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import { currentSession, isCurrentSession } from '../../api/sessionScope';
import paymentResultService from '../../services/paymentResultService';
import downloadBlob from '../../utils/downloadBlob';
import UnderlinedTextButton from '../common/UnderlinedTextButton';

const downloadLabel = '영수증 PDF 다운로드';
const safeReference = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(value);

export default function ReservationReceiptDownload({ merchantUid, reservationCode }) {
    const request = useRef(null);
    const [status, setStatus] = useState('idle');
    useLayoutEffect(() => () => request.current?.abort(), []);

    const download = async () => {
        if (request.current) return;
        const controller = new AbortController();
        const { epoch } = currentSession();
        const isActive = () => !controller.signal.aborted && isCurrentSession(epoch);
        request.current = controller;
        setStatus('loading');
        try {
            const blob = await paymentResultService.getReservationReceiptPdf(merchantUid, controller.signal);
            if (!isActive()) return;
            if (!(blob instanceof Blob) || blob.type !== 'application/pdf' || blob.size === 0) {
                setStatus('error');
                return;
            }
            const reference = safeReference(reservationCode) ? reservationCode : safeReference(merchantUid) ? merchantUid : '';
            downloadBlob(`RESERVE-결제확인서${reference ? `-${reference}` : ''}.pdf`, blob);
            setStatus('idle');
        } catch {
            if (isActive()) setStatus('error');
        } finally {
            request.current = null;
        }
    };

    return <>
        <UnderlinedTextButton onClick={download} aria-label={downloadLabel}
            aria-busy={status === 'loading' || undefined} aria-disabled={status === 'loading' || undefined}>
            {status === 'loading' ? 'PDF 준비 중…' : downloadLabel}
        </UnderlinedTextButton>
        {status === 'error' && <span className="reserve-payment-result__receipt-error" role="status">
            영수증을 받지 못했어요. 잠시 후 다시 시도해주세요.
        </span>}
    </>;
}

ReservationReceiptDownload.propTypes = { merchantUid: PropTypes.string.isRequired, reservationCode: PropTypes.string };
