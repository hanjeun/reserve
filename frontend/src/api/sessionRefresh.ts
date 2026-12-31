import { assertCurrentSession } from './sessionScope';

let inFlight: { scope: number; promise: Promise<unknown> } | null = null;
let writes: Promise<unknown> = Promise.resolve();

/** 같은 출처에서 세션 쿠키를 쓰는 응답이 서로 앞지르지 않게 한다. */
export function writeSessionCookies<T>(scope: number, send: () => Promise<T>, lockSignal?: AbortSignal) {
    const write = () => { assertCurrentSession(scope); lockSignal?.throwIfAborted(); return send(); };
    const run = async () => {
        lockSignal?.throwIfAborted();
        let acquired = false;
        const perform = () => { acquired = true; return write(); };
        try {
            const locks = globalThis.navigator?.locks;
            if (!locks?.request) return await perform();
            return await (lockSignal ? locks.request('reserve-session-cookie', { signal: lockSignal }, perform)
                : locks.request('reserve-session-cookie', perform));
        } catch (error) {
            if (!acquired && typeof error === 'object' && error && 'name' in error && error.name === 'SecurityError') return write();
            throw error;
        }
    };
    const pending = writes.then(run);
    writes = pending.catch(() => {});
    return pending;
}

export function remainingSessionTime(deadline: number) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new DOMException('인증 확인 시간이 지났어요.', 'TimeoutError');
    return remaining;
}

// 같은 탭의 앞선 쓰기와 다른 탭의 잠금 대기만 제한해요. 시작한 재발급은 자체 제한 시간을 사용해요.
async function waitForRefresh(scope: number, send: () => Promise<unknown>, deadline: number, shared?: Promise<unknown>) {
    const remaining = remainingSessionTime(deadline);
    const gate = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const expired = new Promise<never>((_, reject) => {
        timer = setTimeout(() => { gate.abort(); reject(gate.signal.reason); }, remaining);
    });
    try {
        const request = shared ?? writeSessionCookies(scope, () => {
            // 절전 복귀 후 타이머보다 잠금 콜백이 먼저 실행될 수 있어요.
            remainingSessionTime(deadline);
            clearTimeout(timer);
            return send();
        }, gate.signal);
        return await Promise.race([request, expired]);
    } finally { clearTimeout(timer); }
}

/** 세션 확인과 API 재시도가 같은 기기의 재발급 요청을 공유해요. */
export function refreshSessionOnce(scope: number, send: () => Promise<unknown>, deadline?: number) {
    assertCurrentSession(scope);
    const shared = inFlight?.scope === scope ? inFlight.promise : undefined;
    const request = deadline != null ? waitForRefresh(scope, send, deadline, shared) : shared ?? writeSessionCookies(scope, send);
    if (shared) return request;
    const promise: Promise<unknown> = request.then(value => {
        assertCurrentSession(scope);
        return value;
    }).finally(() => {
        if (inFlight?.promise === promise) inFlight = null;
    });
    inFlight = { scope, promise };
    return promise;
}
