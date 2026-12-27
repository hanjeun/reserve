import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { httpStatusOf } from '../utils/listErrorMessage';

export type ReservationChallenge = { code: 'RESERVATION_CHALLENGE_REQUIRED'; action: 'reservation_submit';
    requestId: string; siteKey: string };
type Pending = { scope: string; signal: AbortSignal; resolve: (token: string | null) => void; cancel: () => void };
type Dialog = { open: boolean; challenge: ReservationChallenge; request: Pending };

function isChallenge(value: unknown, requestId: string): value is ReservationChallenge {
    return !!value && typeof value === 'object'
        && 'code' in value && value.code === 'RESERVATION_CHALLENGE_REQUIRED'
        && 'action' in value && value.action === 'reservation_submit'
        && 'requestId' in value && value.requestId === requestId
        && 'siteKey' in value && typeof value.siteKey === 'string' && /^[A-Za-z0-9_-]{1,200}$/.test(value.siteKey);
}

export function reservationChallengeOf(error: unknown, requestId: string): ReservationChallenge | null {
    const challenge = error && typeof error === 'object' && 'data' in error ? error.data : null;
    return httpStatusOf(error) === 428 && isChallenge(challenge, requestId) ? challenge : null;
}

export default function useReservationChallenge(scope: string) {
    const pending = useRef<Pending | null>(null);
    const activeScope = useRef<string | null>(null);
    const [dialog, setDialog] = useState<Dialog | null>(null);
    const finish = useCallback((request: Pending | null, token: string | null, close = true) => {
        if (!request || pending.current !== request) return;
        pending.current = null;
        request.signal.removeEventListener('abort', request.cancel);
        if (close) setDialog(current => current?.request === request ? { ...current, open: false } : current);
        request.resolve(token);
    }, []);
    useLayoutEffect(() => {
        activeScope.current = scope;
        return () => {
            activeScope.current = null;
            finish(pending.current, null, false);
        };
    }, [finish, scope]);

    const solve = (challenge: ReservationChallenge, signal: AbortSignal) => new Promise<string | null>(resolve => {
        if (activeScope.current !== scope || signal.aborted || pending.current) { resolve(null); return; }
        const request: Pending = { scope, signal, resolve, cancel: () => finish(request, null) };
        pending.current = request;
        signal.addEventListener('abort', request.cancel, { once: true });
        setDialog({ open: true, challenge, request });
    });
    const current = dialog?.request.scope === scope ? dialog : null;
    return {
        solve,
        dialogProps: current && {
            open: current.open,
            challenge: current.challenge,
            onClose: current.request.cancel,
            onToken: (token: string) => finish(current.request, token),
        },
    };
}
