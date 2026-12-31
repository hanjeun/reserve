import api from './axios';
import { assertCurrentSession, isCurrentSession, sessionFailure } from './sessionScope';
import { refreshSessionOnce, remainingSessionTime } from './sessionRefresh';
import type memberService from '../services/memberService';

type Member = Awaited<ReturnType<typeof memberService.getMe>>;
type SessionStatus = { member: Member | null; refreshPossible: boolean };
type SessionConfig = { skipAuthRefresh: boolean; timeout?: number };
const SESSION_PATH = '/api/auth/session';
const STARTUP_RETRY_DELAYS = [400, 1200];

let pending: { epoch: number; promise: Promise<Member | null> } | undefined;
let unconfirmed: number | undefined;

export function requireSessionCheck(epoch: number) {
    unconfirmed = epoch;
}

export function needsSessionCheck(epoch: number) {
    return pending?.epoch === epoch || unconfirmed === epoch;
}

function canRetry(failure: unknown) {
    const { status, isSessionExpired, isStaleSession } = sessionFailure(failure);
    if (isSessionExpired || isStaleSession || globalThis.navigator?.onLine === false) return false;
    if (failure && typeof failure === 'object') {
        if ('retryAfterSeconds' in failure && failure.retryAfterSeconds != null) return false;
        if ('name' in failure && (failure.name === 'AbortError' || failure.name === 'CanceledError')) return false;
        if ('code' in failure && failure.code === 'ERR_CANCELED') return false;
    }
    return status == null || status === 408 || status >= 500;
}

// 전송 계층에서 시간 초과나 취소를 알리지 않아도 첫 화면은 시한에 맞춰 대기를 끝내요.
async function getSession(config: SessionConfig, deadline?: number) {
    if (deadline == null) return api.get<SessionStatus>(SESSION_PATH, config);
    const remaining = remainingSessionTime(deadline);
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const expired = new Promise<never>((_, reject) => {
        timer = setTimeout(() => { controller.abort(); reject(controller.signal.reason); }, remaining);
    });
    try {
        const request = api.get<SessionStatus>(SESSION_PATH, { ...config, signal: controller.signal });
        const result = await Promise.race([request, expired]);
        remainingSessionTime(deadline);
        return result;
    } finally { clearTimeout(timer); }
}

// 최초 조회만 재시도해요. 응답이 불확실한 쿠키 재발급은 반복하지 않아요.
async function probe(epoch: number, config: SessionConfig, deadline?: number) {
    let request = config;
    for (let attempt = 0; ; attempt += 1) {
        try { return await getSession(request, deadline); }
        catch (failure) {
            const delay = STARTUP_RETRY_DELAYS[attempt];
            if (!deadline || !delay || !canRetry(failure) || Date.now() + delay >= deadline) throw failure;
            await new Promise<void>(resolve => setTimeout(resolve, delay));
            assertCurrentSession(epoch);
            request = { ...config, timeout: remainingSessionTime(deadline) };
        }
    }
}

// 탭 복귀와 배지 갱신이 겹쳐도 같은 세션 확인과 재발급을 공유해요.
export function readSession(epoch: number, timeout?: number, startup = false): Promise<Member | null> {
    if (pending?.epoch === epoch) return pending.promise;
    const config = { skipAuthRefresh: true, ...(timeout ? { timeout } : {}) };
    const deadline = startup && timeout ? Date.now() + timeout : undefined;
    unconfirmed = undefined;
    const promise: Promise<Member | null> = (async () => {
        let result = await probe(epoch, config, deadline);
        if (!isCurrentSession(epoch)) return null;
        if (!result?.member && result?.refreshPossible) {
            await refreshSessionOnce(epoch, () => api.post<void>('/api/auth/refresh', undefined, config), deadline);
            if (!isCurrentSession(epoch)) return null;
            result = await getSession(deadline ? { ...config, timeout: remainingSessionTime(deadline) } : config, deadline);
        }
        return result?.member ?? null;
    })().catch(error => {
        if (isCurrentSession(epoch)) requireSessionCheck(epoch);
        throw error;
    }).finally(() => {
        if (pending?.promise === promise) pending = undefined;
    });
    pending = { epoch, promise };
    return promise;
}
