import { useEffect, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import api from '../../api/axios';
import { ModalLoading } from '../../components/common';
import ResponsiveModal from '../../components/common/ResponsiveModal';
import QrSymbol from '../../components/common/QrSymbol';
import RollingFieldValue from '../../components/common/RollingFieldValue';
import UnderlinedTextButton from '../../components/common/UnderlinedTextButton';
import { isQrLoginId, qrLoginUrl, QR_LOGIN_EXCHANGE, QR_LOGIN_REQUESTS } from '../../utils/qrLoginLink';

const DEFAULT_INTERVAL = 5_000;
const APPROVAL_GRACE = 5_000;
const MAX_AUTOMATIC_TIME = 2 * 120_000 + APPROVAL_GRACE;
const MAX_FAILURES = 3;
const EXPIRED = 'QR이 만료됐어요. 새로고침해주세요.';
const UNAVAILABLE = 'QR을 사용할 수 없어요. 새로고침해주세요.';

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
    const [refreshLocked, setRefreshLocked] = useState(false);
    const refreshAfter = useRef(0);
    const refreshAction = useRef(null);
    const outcome = useRef(onOutcome);
    useEffect(() => { outcome.current = onOutcome; }, [onOutcome]);

    useEffect(() => {
        if (!open) return undefined;
        const controller = new AbortController();
        const config = { signal: controller.signal, skipAuthRefresh: true, timeout: 8000 };
        let current = null;
        let nextAt = Math.max(Date.now(), refreshAfter.current);
        let stopAt = Date.now() + MAX_AUTOMATIC_TIME;
        let renewed = false;
        let timer;
        let busy = false;
        let stopped = false;
        let paused = false;
        let failures = 0;
        let rotate = false;
        let previousId;
        const deadline = () => current ? Math.min(stopAt, current.expiresAt + APPROVAL_GRACE) : stopAt;
        const clearCode = () => {
            previousId = current?.id ?? previousId;
            current = null;
            rotate = false;
            setChallenge(null);
        };
        const pause = message => {
            clearCode();
            paused = true;
            setRetryManually(true);
            setError(message);
        };
        const replace = manual => {
            if (!manual && (renewed || Date.now() >= deadline())) {
                pause(EXPIRED);
                return;
            }
            clearCode();
            nextAt = Date.now();
            if (manual) stopAt = nextAt + MAX_AUTOMATIC_TIME;
            renewed = !manual;
            failures = 0;
            paused = false;
            setRetryManually(false);
            setError('');
        };

        // 하나의 시계로 다음 요청, QR 표시 만료, 수동 버튼 대기를 관리한다.
        const arm = () => {
            clearTimeout(timer);
            if (stopped || document.hidden) return;
            const now = Date.now();
            if (!busy && !paused && now >= deadline()) pause(EXPIRED);
            if (current && now >= current.expiresAt) {
                setChallenge(null);
                setError('휴대폰 승인을 확인하고 있어요.');
            }
            setRefreshLocked(rotate || now < refreshAfter.current);
            let wakeAt = busy || paused ? Infinity : Math.min(nextAt, deadline());
            if (current && now < current.expiresAt) wakeAt = Math.min(wakeAt, current.expiresAt);
            if (now < refreshAfter.current) wakeAt = Math.min(wakeAt, refreshAfter.current);
            if (Number.isFinite(wakeAt)) timer = setTimeout(run, Math.min(2_147_483_647, Math.max(0, wakeAt - now)));
        };
        async function run() {
            if (stopped || document.hidden) return;
            const started = Date.now();
            if (busy || paused || started < nextAt || started >= deadline()) {
                arm();
                return;
            }
            busy = true;
            arm();
            try {
                if (!current) {
                    refreshAfter.current = started + DEFAULT_INTERVAL;
                    const data = await api.post(QR_LOGIN_REQUESTS, { rememberMe, previousId }, config);
                    if (stopped) return;
                    if (!validChallenge(data)) throw new Error('QR 정보를 불러오지 못했어요.');
                    current = { ...data, expiresAt: started + data.expiresIn * 1000, intervalMs: data.interval * 1000 };
                    previousId = undefined;
                    nextAt = started + current.intervalMs;
                    refreshAfter.current = nextAt;
                    if (Date.now() < current.expiresAt) setChallenge(current);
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
                    // 만료 전에 시작한 조회의 지연 응답으로 마지막 승인을 놓치지 않는다.
                    if (rotate || started >= current.expiresAt) {
                        replace(rotate);
                        return;
                    }
                    nextAt = started + current.intervalMs;
                }
                failures = 0;
                setError('');
            } catch (failure) {
                if (stopped) return;
                const status = failure.status ?? failure.response?.status;
                if (status === 410 && current && (rotate || started + 1000 >= current.expiresAt)) {
                    replace(rotate);
                } else if (status === 429 || status === 503 || failure.isResponseUnconfirmed) {
                    rotate = false;
                    const serverWait = Number.isFinite(failure.retryAfterSeconds) ? failure.retryAfterSeconds * 1000 : 0;
                    const delay = Math.max(serverWait, Math.min(60_000, (current?.intervalMs ?? DEFAULT_INTERVAL) * 2 ** failures));
                    nextAt = Date.now() + delay;
                    refreshAfter.current = nextAt;
                    failures += 1;
                    if (failures >= MAX_FAILURES || nextAt >= deadline() || delay > 60_000) {
                        pause('QR 확인을 멈췄어요. 잠시 후 새로고침해주세요.');
                    } else setError('연결을 기다리고 있어요. 잠시 후 자동으로 다시 확인해요.');
                } else {
                    pause(status === 410 ? UNAVAILABLE : failure.message || 'QR을 불러오지 못했어요.');
                }
            } finally {
                busy = false;
                arm();
            }
        }
        refreshAction.current = () => {
            if (stopped || document.hidden || rotate || (!current && !paused) || Date.now() < refreshAfter.current) return;
            // 교환 중에는 승인·추가 인증 결과가 새로고침보다 우선한다.
            if (busy) rotate = true;
            else replace(true);
            arm();
        };
        document.addEventListener('visibilitychange', arm);
        timer = setTimeout(() => {
            setChallenge(null);
            setRetryManually(false);
            setError('');
            run();
        }, 0);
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
    const qrPlaceholder = retryManually
        ? <span role="status">{error}</span>
        : <ModalLoading text={error || 'QR을 불러오는 중이에요'} minHeight="0px" />;
    return <ResponsiveModal title="QR로 로그인" open={open} onCancel={onClose} footer={null} rootClassName="reserve-qr-modal"
        width={400} mobileSize="content" centered afterClose={() => {
            setChallenge(null); setError(''); setRetryManually(false);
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
                    onClick={refresh} disabled={refreshLocked || !challenge && !retryManually}>새로고침</UnderlinedTextButton>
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
