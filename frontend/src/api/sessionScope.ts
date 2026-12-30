/** 계정 경계의 요청 세대. 토큰·개인정보는 보관하지 않는다. */
let epoch = 0;
let controller = new AbortController();

// 다른 탭의 로그인이 쿠키부터 바꿔도 화면을 연 계정에만 저장해요.
export const memberScope = (memberId: number | string) => ({ headers: { 'X-Reserve-Member-Id': String(memberId) } });

export const currentSession = () => ({ epoch, signal: controller.signal });
export const isCurrentSession = (value: number) => value === epoch;
export const advanceSession = () => {
    controller.abort();
    controller = new AbortController();
    epoch += 1;
    return epoch;
};
export function sessionFailure(error: unknown) {
    if (!error || typeof error !== 'object') return {};
    return {
        status: 'status' in error && typeof error.status === 'number' ? error.status : undefined,
        isSessionExpired: 'isSessionExpired' in error && Boolean(error.isSessionExpired),
        isStaleSession: 'isStaleSession' in error && Boolean(error.isStaleSession),
    };
}

export class StaleSessionError extends Error {
    readonly isStaleSession = true;

    constructor() {
        super('계정이 변경되어 이전 요청을 취소했어요.');
        this.name = 'StaleSessionError';
    }
}
export const assertCurrentSession = (value: number) => {
    if (!isCurrentSession(value)) throw new StaleSessionError();
};
