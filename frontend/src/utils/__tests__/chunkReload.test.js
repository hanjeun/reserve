import { describe, expect, it, vi } from 'vitest';
import { installChunkReloadHandler, isChunkLoadError, loadPageModule, reloadOnceForPageError } from '../chunkReload';

const fakeWindow = (storage = new Map()) => {
    const target = new EventTarget();
    return {
        addEventListener: target.addEventListener.bind(target),
        removeEventListener: target.removeEventListener.bind(target),
        dispatchEvent: target.dispatchEvent.bind(target),
        location: { reload: vi.fn() },
        sessionStorage: {
            getItem: key => (storage.has(key) ? storage.get(key) : null),
            setItem: (key, value) => { storage.set(key, value); },
        },
    };
};

describe('stale chunk reload guard', () => {
    it.each(['Importing a module script failed.', 'Failed to fetch dynamically imported module: /assets/Profile.js'])(
        '화면 파일을 다시 받으면 문서를 새로고침하지 않아요 (%s)', async message => {
            vi.useFakeTimers();
            const win = fakeWindow();
            const dispose = installChunkReloadHandler(win);
            const load = vi.fn().mockImplementationOnce(async () => {
                const payload = new TypeError(message);
                win.dispatchEvent(Object.assign(new Event('vite:preloadError'), { payload }));
                throw payload;
            }).mockResolvedValue('profile');
            try {
                const module = loadPageModule(load);
                await vi.advanceTimersByTimeAsync(599);
                expect(load).toHaveBeenCalledOnce();
                await vi.advanceTimersByTimeAsync(1);
                await expect(module).resolves.toBe('profile');
                expect(load).toHaveBeenCalledTimes(2);
                expect(win.location.reload).not.toHaveBeenCalled();
            } finally { dispose(); vi.useRealTimers(); }
        });

    it('다른 주소로 재시도해도 한 번만 요청하고 마지막 오류를 전달해요', async () => {
        vi.useFakeTimers();
        const load = vi.fn().mockRejectedValue(new TypeError('Importing a module script failed.'));
        const last = new TypeError('Failed to fetch dynamically imported module');
        const retry = vi.fn().mockRejectedValue(last);
        try {
            const result = expect(loadPageModule(load, retry)).rejects.toBe(last);
            await vi.runAllTimersAsync();
            await result;
            expect(load).toHaveBeenCalledOnce();
            expect(retry).toHaveBeenCalledOnce();
        } finally { vi.useRealTimers(); }
    });

    it('재시도 전에 오프라인으로 바뀌면 추가 요청을 중단해요', async () => {
        vi.useFakeTimers();
        const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
        const load = vi.fn().mockRejectedValue(new TypeError('Importing a module script failed.'));
        const retry = vi.fn();
        try {
            const result = expect(loadPageModule(load, retry)).rejects.toThrow('Importing');
            await vi.advanceTimersByTimeAsync(100);
            online.mockReturnValue(false);
            await vi.runAllTimersAsync();
            await result;
            expect(retry).not.toHaveBeenCalled();
        } finally { online.mockRestore(); vi.useRealTimers(); }
    });

    it('미리 읽기는 실패해도 현재 문서를 유지하고 렌더 중 재시도까지 실패하면 경계에 전달해요', async () => {
        vi.useFakeTimers();
        const win = fakeWindow();
        const dispose = installChunkReloadHandler(win);
        const load = vi.fn(async () => {
            const payload = new TypeError('Importing a module script failed.');
            win.dispatchEvent(Object.assign(new Event('vite:preloadError'), { payload }));
            throw payload;
        });
        try {
            await expect(loadPageModule(load, false)).rejects.toThrow('Importing');
            await vi.advanceTimersByTimeAsync(0);
            expect(load).toHaveBeenCalledOnce();
            const rejected = expect(loadPageModule(load)).rejects.toThrow('Importing');
            await vi.runAllTimersAsync();
            await rejected;
            expect(load).toHaveBeenCalledTimes(3);
            expect(win.location.reload).not.toHaveBeenCalled();
            expect(reloadOnceForPageError(win)).toBe(true);
            expect(reloadOnceForPageError(win)).toBe(false);
        } finally { dispose(); vi.useRealTimers(); }
    });

    it('렌더 오류와 오프라인, 결제·인증 복귀에서는 재시도하지 않아요', async () => {
        const load = vi.fn().mockRejectedValue(new TypeError('Importing a module script failed.'));
        const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
        const path = location.href;
        try {
            await expect(loadPageModule(load)).rejects.toThrow('Importing');
            online.mockReturnValue(true);
            for (const url of ['/payment/result', '/oauth2/callback', '/qr/approve']) {
                history.replaceState(null, '', url);
                await expect(loadPageModule(load)).rejects.toThrow('Importing');
            }
            history.replaceState(null, '', '/profile');
            load.mockRejectedValueOnce(new TypeError('render failed'));
            await expect(loadPageModule(load)).rejects.toThrow('render failed');
            expect(load).toHaveBeenCalledTimes(5);
        } finally { online.mockRestore(); history.replaceState(null, '', path); }
    });

    it('recognises dynamic import failures across browsers but not ordinary render errors', () => {
        expect(isChunkLoadError(new TypeError('Failed to fetch dynamically imported module: /assets/a-1234abcd.js'))).toBe(true);
        expect(isChunkLoadError(new TypeError('error loading dynamically imported module'))).toBe(true);
        expect(isChunkLoadError(new TypeError('Importing a module script failed.'))).toBe(true);
        expect(isChunkLoadError(new Error('Unable to preload CSS for /assets/a-1234abcd.css'))).toBe(true);
        expect(isChunkLoadError(new Error('Cannot read properties of undefined'))).toBe(false);
        expect(isChunkLoadError(undefined)).toBe(false);
    });

    it('reloads once on vite:preloadError and not again inside the guard window', () => {
        const win = fakeWindow();
        const uninstall = installChunkReloadHandler(win);

        win.dispatchEvent(new Event('vite:preloadError'));
        win.dispatchEvent(new Event('vite:preloadError'));
        expect(win.location.reload).toHaveBeenCalledOnce();

        uninstall();
        win.dispatchEvent(new Event('vite:preloadError'));
        expect(win.location.reload).toHaveBeenCalledOnce();
    });

    it('allows another reload after the guard window passes', () => {
        const win = fakeWindow();
        expect(reloadOnceForPageError(win, 1_000_000)).toBe(true);
        expect(reloadOnceForPageError(win, 1_010_000)).toBe(false);
        expect(reloadOnceForPageError(win, 1_040_000)).toBe(true);
        expect(win.location.reload).toHaveBeenCalledTimes(2);
    });

    it('does not auto-reload when session storage is unavailable, so it can never loop', () => {
        const win = fakeWindow();
        win.sessionStorage.getItem = () => { throw new DOMException('blocked', 'SecurityError'); };
        expect(reloadOnceForPageError(win)).toBe(false);
        expect(win.location.reload).not.toHaveBeenCalled();
    });

    it.each(['/payment/result', '/oauth2/callback', '/qr/approve', '/qr/check-in'])('keeps %s out of automatic navigation', pathname => {
        const win = fakeWindow();
        win.location.pathname = pathname;
        installChunkReloadHandler(win);
        win.dispatchEvent(new Event('vite:preloadError'));
        expect(reloadOnceForPageError(win)).toBe(false);
        expect(win.location.reload).not.toHaveBeenCalled();
    });
});
