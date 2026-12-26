/** 계정 경계의 요청 세대. 토큰·개인정보는 보관하지 않는다. */
let epoch = 0;
let controller = new AbortController();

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
