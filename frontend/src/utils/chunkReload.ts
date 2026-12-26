// 청크와 화면 오류가 겹쳐도 탭마다 한 번만 자동 새로고침해요.
const RELOAD_AT_KEY = 'reserve:chunk-reload-at';
const RELOAD_GUARD_MS = 30_000;

// 브라우저별 동적 import·CSS 사전 로드 오류를 구분한다.
const CHUNK_ERROR_PATTERN = /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Unable to preload CSS/i;

export const isChunkLoadError = (error: unknown) => typeof error === 'object' && error !== null
    && 'message' in error && CHUNK_ERROR_PATTERN.test(String(error.message ?? ''));

/** 가드가 허락하면 새로고침하고 true, 아니면 아무것도 하지 않고 false. */
export const reloadOnceForPageError = (win = window, now = Date.now()) => {
    // 결제·인증·QR 복귀 주소는 자동으로 다시 열지 않아요.
    if (win.navigator?.onLine === false || /^\/(?:payment|oauth2|qr)(?:\/|$)/i.test(win.location.pathname)) return false;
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
    const handler = () => { reloadOnceForPageError(win); };
    win.addEventListener('vite:preloadError', handler);
    return () => win.removeEventListener('vite:preloadError', handler);
};
