// 청크와 화면 오류가 겹쳐도 탭마다 한 번만 자동 새로고침해요.
const RELOAD_AT_KEY = 'reserve:chunk-reload-at';
const RELOAD_GUARD_MS = 30_000;

// 브라우저별 동적 import·CSS 사전 로드 오류를 구분한다.
const MODULE_ERROR_PATTERN = /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed/i;
const pageFailures = new WeakSet<object>();
const protectedReturn = (win: Window) => /^\/(?:payment|oauth2|qr)(?:\/|$)/i.test(win.location.pathname);
const canRecover = (win: Window) => win.navigator?.onLine !== false && !protectedReturn(win);

const isModuleFailure = (error: unknown): error is Error => typeof error === 'object' && error !== null
    && 'message' in error && MODULE_ERROR_PATTERN.test(String(error.message));
export const isChunkLoadError = (error: unknown) => isModuleFailure(error) || (typeof error === 'object' && error !== null
    && 'message' in error && /Unable to preload CSS/i.test(String(error.message)));

// Vite는 import가 거절되기 전에 같은 오류로 preloadError를 보내요.
// 페이지 로더가 처리한 오류는 마지막 실패만 React 경계에서 복구해요.
export async function loadPageModule<T>(load: () => Promise<T>, retry: false | (() => Promise<T>) = load): Promise<T> {
    try {
        return await load();
    } catch (error) {
        if (!isModuleFailure(error)) throw error;
        pageFailures.add(error);
        if (!retry || !canRecover(window)) throw error;
        await new Promise(resolve => setTimeout(resolve, 600));
        if (!canRecover(window)) throw error;
        return loadPageModule(retry, false);
    }
}

/** 가드가 허락하면 새로고침하고 true, 아니면 아무것도 하지 않고 false. */
export const reloadOnceForPageError = (win = window, now = Date.now()) => {
    // 결제·인증·QR 복귀 주소는 자동으로 다시 열지 않아요.
    if (!canRecover(win)) return false;
    try {
        const last = Number(win.sessionStorage.getItem(RELOAD_AT_KEY));
        if (Number.isFinite(last) && last > 0 && now - last < RELOAD_GUARD_MS) return false;
        win.sessionStorage.setItem(RELOAD_AT_KEY, String(now));
    } catch {
        return false;
    }
    win.location.reload();
    return true;
};

/**
 * main.jsx 에서 한 번 설치한다. preventDefault 는 하지 않는다 — 새로고침이 막힌 경우에도
 * 오류가 lazy 컴포넌트까지 전달돼 오류 경계가 안내 화면을 그려야 하기 때문이다.
 */
export const installChunkReloadHandler = (win = window) => {
    const handler = (event: Event) => {
        const { payload } = event as Event & { payload?: unknown };
        if (!isModuleFailure(payload)) {
            reloadOnceForPageError(win);
            return;
        }
        const path = win.location.pathname;
        setTimeout(() => {
            if (path === win.location.pathname && !pageFailures.has(payload)) reloadOnceForPageError(win);
        }, 0);
    };
    win.addEventListener('vite:preloadError', handler);
    return () => win.removeEventListener('vite:preloadError', handler);
};
