import { useEffect, useEffectEvent, useRef, useState } from 'react';
import Button from '../common/Button';
import ResponsiveModal from '../common/ResponsiveModal';

import type { ReservationChallenge } from '../../hooks/useReservationChallenge';

type ChallengeProps = { challenge: ReservationChallenge; onToken: (token: string) => void };
type ModalProps = ChallengeProps & { open: boolean; onClose: () => void };
type Turnstile = {
    render(container: HTMLElement, options: {
        sitekey: string; action: string; cData: string; size: 'flexible'; language: 'ko';
        'response-field': false; retry: 'never'; 'refresh-expired': 'manual';
        callback: (token: string) => void; 'error-callback': () => void;
        'expired-callback': () => void; 'timeout-callback': () => void;
    }): string | undefined;
    remove(id: string): void;
};
declare global { interface Window { turnstile?: Turnstile } }

const SCRIPT_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
let scriptLoad: Promise<Turnstile> | undefined;

function loadTurnstile() {
    if (window.turnstile?.render) return Promise.resolve(window.turnstile);
    scriptLoad ??= new Promise<Turnstile>((resolve, reject) => {
        const script = document.createElement('script');
        script.src = SCRIPT_URL;
        script.async = true;
        const fail = () => {
            clearTimeout(timer);
            script.remove();
            reject(new Error('Turnstile script could not be loaded'));
        };
        const timer = setTimeout(fail, 10_000);
        script.onerror = fail;
        script.onload = () => {
            if (!window.turnstile?.render) { fail(); return; }
            clearTimeout(timer);
            resolve(window.turnstile);
        };
        document.head.appendChild(script);
    }).catch(error => {
        scriptLoad = undefined;
        throw error;
    });
    return scriptLoad;
}

function TurnstileWidget({ challenge, onToken }: ChallengeProps) {
    const { siteKey, action, requestId } = challenge;
    const container = useRef<HTMLDivElement>(null);
    const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
    const [retry, setRetry] = useState(0);
    const complete = useEffectEvent((token: string) => onToken(token));
    useEffect(() => {
        let active = true;
        let widget: string | undefined;
        let api: Turnstile | undefined;
        const fail = () => { if (active) setStatus('error'); };
        void loadTurnstile().then(turnstile => {
            if (!active || !container.current) return;
            api = turnstile;
            widget = api.render(container.current, {
                sitekey: siteKey, action, cData: requestId, size: 'flexible', language: 'ko',
                'response-field': false, retry: 'never', 'refresh-expired': 'manual',
                callback: token => {
                    if (!active) return;
                    if (typeof token === 'string' && token.length) complete(token);
                    else fail();
                },
                'error-callback': fail, 'expired-callback': fail, 'timeout-callback': fail,
            });
            if (widget == null) fail();
            else setStatus(current => current === 'loading' ? 'ready' : current);
        }).catch(fail);
        return () => {
            active = false;
            if (widget != null) api?.remove(widget);
        };
    }, [siteKey, action, requestId, retry]);

    return <>
        {status === 'loading' && <p role="status">예약 확인을 불러오는 중이에요.</p>}
        <div ref={container} hidden={status === 'error'} />
        {status === 'error' && <>
            <p role="alert">예약 확인을 완료하지 못했어요.</p>
            <Button variant="ghost-sm" onClick={() => { setStatus('loading'); setRetry(value => value + 1); }}>다시 불러오기</Button>
        </>}
    </>;
}

export default function ReservationChallengeModal({ open, challenge, onClose, onToken }: ModalProps) {
    return <ResponsiveModal open={open} onCancel={onClose} title="예약 확인" centered width={440}
        mask={{ closable: false }} destroyOnHidden footer={<Button variant="ghost" onClick={onClose}>취소</Button>}>
        <TurnstileWidget challenge={challenge} onToken={onToken} />
    </ResponsiveModal>;
}
