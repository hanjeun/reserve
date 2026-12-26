import api from './axios';
import { isCurrentSession } from './sessionScope';
import { refreshSessionOnce } from './sessionRefresh';
import type memberService from '../services/memberService';

type Member = Awaited<ReturnType<typeof memberService.getMe>>;
type SessionStatus = { member: Member | null; refreshPossible: boolean };

let pending: { epoch: number; promise: Promise<Member | null> } | undefined;
let unconfirmed: number | undefined;

export function requireSessionCheck(epoch: number) {
    unconfirmed = epoch;
}

export function needsSessionCheck(epoch: number) {
    return pending?.epoch === epoch || unconfirmed === epoch;
}

// 탭 복귀와 배지 갱신이 겹쳐도 같은 세션 확인과 재발급을 공유해요.
export function readSession(epoch: number, timeout?: number): Promise<Member | null> {
    if (pending?.epoch === epoch) return pending.promise;
    const config = { skipAuthRefresh: true, ...(timeout ? { timeout } : {}) };
    unconfirmed = undefined;
    const promise: Promise<Member | null> = (async () => {
        let result = await api.get<SessionStatus>('/api/auth/session', config);
        if (!isCurrentSession(epoch)) return null;
        if (!result?.member && result?.refreshPossible) {
            await refreshSessionOnce(epoch, () => api.post<void>('/api/auth/refresh', undefined, config));
            if (!isCurrentSession(epoch)) return null;
            result = await api.get<SessionStatus>('/api/auth/session', config);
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
