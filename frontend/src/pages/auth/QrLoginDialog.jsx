import { useEffect, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import api from '../../api/axios';
import { ModalLoading } from '../../components/common';
import ResponsiveModal from '../../components/common/ResponsiveModal';
import QrSymbol from '../../components/common/QrSymbol';
import RollingFieldValue from '../../components/common/RollingFieldValue';
import UnderlinedTextButton from '../../components/common/UnderlinedTextButton';
import { isQrLoginId, qrLoginUrl, QR_LOGIN_EXCHANGE, QR_LOGIN_REQUESTS } from '../../utils/qrLoginLink';

const validChallenge = value => isQrLoginId(value?.id) && /^[0-9]{6}$/.test(value.code)
    && Number.isInteger(value.expiresIn) && value.expiresIn > 0 && value.expiresIn <= 120
    && Number.isInteger(value.interval) && value.interval >= 5 && value.interval <= 60;

function QrCountdown({ expiresAt, open }) {
    const [now, setNow] = useState(Date.now);
    useEffect(() => {
        if (!open) return undefined;
        let timer;
        const sync = () => {
            clearTimeout(timer);
            if (document.hidden) return;
            const currentTime = Date.now();
            setNow(currentTime);
            const left = expiresAt - currentTime;
            if (left > 0) timer = setTimeout(sync, left % 1000 || 1000);
        };
        sync();
        document.addEventListener('visibilitychange', sync);
        return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', sync); };
    }, [expiresAt, open]);
    const left = Math.max(0, Math.min(120, Math.ceil((expiresAt - now) / 1000)));
    const time = `${String(Math.floor(left / 60)).padStart(2, '0')}:${String(left % 60).padStart(2, '0')}`;
    return <span className="reserve-qr-countdown" role="timer" aria-live="off" aria-label={`QR 남은 시간 ${time}`}>
        <span aria-hidden="true">{[...time].map((digit, index) => digit === ':' ? ':'
            : <RollingFieldValue key={index} value={digit} direction="down" digitCount={index === 3 ? 6 : 10}>
                {digit}
            </RollingFieldValue>)}</span>
    </span>;
}

QrCountdown.propTypes = { expiresAt: PropTypes.number.isRequired, open: PropTypes.bool.isRequired };

export default function QrLoginDialog({ open, rememberMe, onClose, onOutcome }) {
    const [challenge, setChallenge] = useState(null);
    const [error, setError] = useState('');
    const [retryManually, setRetryManually] = useState(false);
    const [preparing, setPreparing] = useState(false);
    const refreshAction = useRef(null);
    const outcome = useRef(onOutcome);
    useEffect(() => { outcome.current = onOutcome; }, [onOutcome]);

    useEffect(() => {
        if (!open) return undefined;
        const controller = new AbortController();
        const config = { signal: controller.signal, skipAuthRefresh: true, timeout: 8000 };
        let current;
        let nextAt = Date.now();
        let timer;
        let busy = false;
        let stopped = false;
        let failures = 0;
        let rotate = false;
        let previousId;
        let retryNotBefore = 0;
        const arm = () => {
            clearTimeout(timer);
            if (!stopped && !busy && !document.hidden) timer = setTimeout(run, Math.max(0, nextAt - Date.now()));
        };
        async function run() {
            if (stopped || busy || document.hidden) return;
            busy = true;
            try {
                if (rotate) {
                    previousId = current?.id ?? previousId;
                    current = null;
                    rotate = false;
                }
                if (!current || Date.now() > current.expiresAt + current.intervalMs) {
                    current = null;
                    setPreparing(true);
                    const data = await api.post(QR_LOGIN_REQUESTS, { rememberMe, previousId }, config);
                    if (stopped) return;
                    if (!validChallenge(data)) throw new Error('QR 정보를 불러오지 못했어요.');
                    current = { ...data, expiresAt: Date.now() + data.expiresIn * 1000, intervalMs: data.interval * 1000 };
                    previousId = undefined;
                    setPreparing(false);
                    setRetryManually(false);
                    setChallenge(current);
                } else {
                    const result = await api.post(QR_LOGIN_EXCHANGE, { id: current.id }, config);
                    if (stopped) return;
                    if ((result?.state === 'COMPLETE' && result.member) || (result?.state === 'MFA' && result.mfa?.mfaRequired)) {
                        stopped = true;
                        refreshAction.current = null;
                        outcome.current(result);
                        return;
                    }
                    if (result?.state !== 'PENDING') throw new Error('로그인 결과를 확인하지 못했어요.');
                    if (Date.now() >= current.expiresAt) current = null;
                }
                failures = 0;
                retryNotBefore = 0;
                setError('');
                nextAt = current ? Date.now() + current.intervalMs : Date.now();
            } catch (failure) {
                if (stopped) return;
                setPreparing(false);
                const status = failure.status ?? failure.response?.status;
                if (status === 410 && current && (rotate || Date.now() + 1000 >= current.expiresAt)) {
                    current = null;
                    nextAt = Date.now();
                } else if (status === 429 || failure.isResponseUnconfirmed) {
                    const retrySeconds = failure.retryAfterSeconds;
                    const delay = Number.isFinite(retrySeconds) && retrySeconds > 0 ? retrySeconds * 1000
                        : Math.min(60_000, 5_000 * 2 ** Math.min(failures++, 4));
                    nextAt = Date.now() + delay;
                    retryNotBefore = nextAt;
                    setError('연결을 기다리고 있어요. 잠시 후 자동으로 다시 확인해요.');
                } else {
                    stopped = true;
                    setChallenge(null);
                    setRetryManually(true);
                    setError(status === 410 ? 'QR을 사용할 수 없어요. 새 QR을 표시해주세요.'
                        : failure.message || 'QR을 불러오지 못했어요.');
                }
            } finally {
                busy = false;
                if (rotate && !stopped) nextAt = Math.max(Date.now(), retryNotBefore);
                arm();
            }
        }
        refreshAction.current = () => {
            // 이미 보낸 교환 요청은 먼저 끝내고 새 코드로 바꿔요.
            rotate = true;
            if (busy) return;
            stopped = false;
            nextAt = Math.max(Date.now(), retryNotBefore);
            arm();
        };
        document.addEventListener('visibilitychange', arm);
        arm();
        return () => {
            stopped = true;
            refreshAction.current = null;
            controller.abort();
            clearTimeout(timer);
            document.removeEventListener('visibilitychange', arm);
        };
    }, [open, rememberMe]);

    const refresh = () => {
        refreshAction.current?.();
    };
    const qrPlaceholder = retryManually && !preparing
        ? <span role="status">{error}</span>
        : <ModalLoading text={preparing ? 'QR을 불러오는 중이에요' : error || 'QR을 불러오는 중이에요'} minHeight="0px" />;
    return <ResponsiveModal title="QR로 로그인" open={open} onCancel={onClose} footer={null} rootClassName="reserve-qr-modal"
        width={400} mobileSize="content" centered afterClose={() => {
            setChallenge(null); setError(''); setRetryManually(false); setPreparing(false);
        }}>
        <div className="reserve-qr-login-content" data-sentry-block>
            <QrSymbol value={challenge ? qrLoginUrl(challenge.id) : ''} size={224} title="휴대폰으로 스캔할 RESERVE 로그인 QR"
                placeholder={challenge ? null : qrPlaceholder} />
            <div className={challenge ? undefined : 'reserve-qr-login-pending'}>
                휴대폰 카메라로 스캔한 뒤 숫자를 입력해주세요.{' '}
                <strong className="reserve-qr-approval-code">
                    <span aria-hidden="true">{challenge?.code ?? '000000'}</span>
                    {challenge && <span className="reserve-sr-only">{challenge.code.split('').join(' ')}</span>}
                </strong>
            </div>
            <div className="reserve-qr-login-actions">
                {challenge ? <QrCountdown expiresAt={challenge.expiresAt} open={open} />
                    : <span className="reserve-qr-countdown reserve-qr-login-pending">00:00</span>}
                <UnderlinedTextButton className={challenge || retryManually ? undefined : 'reserve-qr-login-pending'}
                    onClick={refresh} disabled={preparing || !challenge && !retryManually}>새로고침</UnderlinedTextButton>
            </div>
            {challenge && error && <div role="status">{error}</div>}
        </div>
    </ResponsiveModal>;
}

QrLoginDialog.propTypes = {
    open: PropTypes.bool.isRequired,
    rememberMe: PropTypes.bool.isRequired,
    onClose: PropTypes.func.isRequired,
    onOutcome: PropTypes.func.isRequired,
};
