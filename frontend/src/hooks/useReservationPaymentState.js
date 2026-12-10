import { useCallback, useState, useSyncExternalStore } from 'react';
import { reservationPaymentDeadline } from '../utils/reservationPayment';

let timer;
const listeners = new Set();
function createClock() {
    let value = Date.now();
    return { snapshot: () => value, update: now => { value = now; } };
}
function refresh() {
    clearTimeout(timer);
    timer = undefined;
    if (document.visibilityState === 'hidden') return;
    const observedAt = Date.now();
    let nextDeadline = Infinity;
    for (const item of listeners) {
        if (item.deadline > observedAt) nextDeadline = Math.min(nextDeadline, item.deadline);
        item.notify(observedAt);
    }
    if (Number.isFinite(nextDeadline)) timer = setTimeout(refresh, Math.min(1000 - observedAt % 1000, nextDeadline - observedAt));
}
function watch(deadline, notify) {
    if (deadline == null) return () => {};
    const item = { deadline, notify };
    listeners.add(item);
    if (listeners.size === 1) document.addEventListener('visibilitychange', refresh);
    refresh();
    return () => {
        listeners.delete(item);
        if (!listeners.size) {
            clearTimeout(timer); timer = undefined;
            document.removeEventListener('visibilitychange', refresh);
        }
    };
}

export function useDeadlineSeconds(deadline) {
    const [clock] = useState(createClock);
    const subscribe = useCallback(notify => watch(deadline, value => { clock.update(value); notify(); }), [deadline, clock]);
    const now = useSyncExternalStore(subscribe, clock.snapshot, clock.snapshot);
    return deadline == null ? null : Math.max(0, Math.ceil((deadline - now) / 1000));
}

/** 표시와 실행 도구가 같은 서버 기한과 하나의 화면 시계를 사용한다. */
export default function useReservationPaymentState(reservation) {
    const deadline = reservationPaymentDeadline(reservation);
    const seconds = useDeadlineSeconds(deadline);
    return { deadline, seconds, expired: seconds === 0 };
}
