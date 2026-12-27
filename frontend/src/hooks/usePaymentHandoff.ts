import { useEffect, useEffectEvent, useRef } from 'react';
import type { PaymentResponse } from '@portone/browser-sdk/v2';
import useAuthStore from '../store/useAuthStore';

export const PAYMENT_HANDOFF = Symbol('payment-handoff');

type Order = { merchantUid: string };
type SdkRequest = () => Promise<PaymentResponse | undefined>;
type HandoffResult = PaymentResponse | undefined | typeof PAYMENT_HANDOFF;
type BeginHandoff = {
    (order: Order): undefined;
    (order: Order, request: SdkRequest): Promise<HandoffResult>;
};
type ActiveHandoff = Order & {
    revision: number; away: boolean; frame: HTMLElement | null; pendingSdk: boolean; historyRestored: boolean;
    dispose: () => void; resolve?: (result: typeof PAYMENT_HANDOFF) => void;
};

/** SDK 응답과 실제 창 수명을 함께 확인하며 미확정 주문은 결과 조회로만 넘겨요. */
export default function usePaymentHandoff(onReturn: (order: Order) => void): BeginHandoff;
export default function usePaymentHandoff(onReturn: (order: Order) => void) {
    const revision: number = useAuthStore(state => state.sessionRevision);
    const current = useRef<ActiveHandoff | null>(null);
    const recoverRef = useRef<(() => void) | null>(null);
    const returned = useEffectEvent((order: Order) => onReturn(order));
    useEffect(() => {
        const recover = () => {
            const order = current.current;
            if (!order || order.revision !== useAuthStore.getState().sessionRevision || document.visibilityState === 'hidden') return;
            // 인증 중인 프레임이나 팝업으로 나간 사용자를 시간만으로 중단하지 않아요.
            if (order.frame?.isConnected || !order.historyRestored && order.away && !document.hasFocus()) return;
            if (order.pendingSdk && !order.frame && !order.historyRestored) return;
            current.current = null;
            order.dispose();
            order.resolve?.(PAYMENT_HANDOFF);
            returned(order);
        };
        recoverRef.current = recover;
        const away = () => { if (current.current) current.current.away = true; };
        const visible = () => {
            if (document.visibilityState === 'hidden') away();
            else if (current.current?.away) { current.current.away = false; recover(); }
        };
        const focus = () => { if (current.current?.away) { current.current.away = false; recover(); } };
        const shown = (event: PageTransitionEvent) => {
            if (!event.persisted || !current.current) return;
            current.current.historyRestored = true;
            recover();
        };
        document.addEventListener('visibilitychange', visible);
        window.addEventListener('blur', away);
        window.addEventListener('focus', focus);
        window.addEventListener('pageshow', shown);
        return () => {
            const order = current.current;
            current.current = null;
            recoverRef.current = null;
            order?.dispose();
            order?.resolve?.(PAYMENT_HANDOFF);
            document.removeEventListener('visibilitychange', visible);
            window.removeEventListener('blur', away);
            window.removeEventListener('focus', focus);
            window.removeEventListener('pageshow', shown);
        };
    }, [revision]);
    return (order: Order, request?: SdkRequest) => {
        const previous = current.current;
        previous?.dispose();
        previous?.resolve?.(PAYMENT_HANDOFF);
        const value = { ...order, revision: useAuthStore.getState().sessionRevision,
            away: document.visibilityState === 'hidden', frame: null, pendingSdk: Boolean(request), historyRestored: false } as ActiveHandoff;
        const priorFrame = document.getElementById('imp-iframe');
        let observer: MutationObserver | undefined;
        let closeTimer: ReturnType<typeof setTimeout> | null | undefined;
        const timer = setTimeout(() => recoverRef.current?.(), 10_000);
        value.dispose = () => { clearTimeout(timer); clearTimeout(closeTimer!); observer?.disconnect(); };
        current.current = value;
        if (!request) return undefined;
        return new Promise<HandoffResult>((resolve, reject) => {
            value.resolve = resolve;
            const inspect = () => {
                if (current.current !== value) return;
                // PortOne 최상위 프레임만 관찰하고 외부 카드사 문서에는 접근하지 않아요.
                const frame = document.getElementById('imp-iframe');
                if (frame && frame !== priorFrame) { value.frame = frame; clearTimeout(closeTimer!); closeTimer = null; }
                else if (value.frame && !value.frame.isConnected && !closeTimer)
                    closeTimer = setTimeout(() => recoverRef.current?.(), 300);
            };
            observer = new MutationObserver(inspect);
            observer.observe(document.body, { childList: true, subtree: true });
            inspect();
            Promise.resolve().then<HandoffResult>(() => current.current === value ? request() : PAYMENT_HANDOFF).then(response => {
                if (current.current !== value) return;
                current.current = null; value.dispose(); resolve(response);
            }, error => {
                if (current.current !== value) return;
                current.current = null; value.dispose(); reject(error);
            });
        });
    };
}
