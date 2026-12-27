import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import useAuthStore from './useAuthStore';
import api from '../api/axios';
import { currentSession } from '../api/sessionScope';
import * as attachmentDisk from '../utils/chatAttachmentDiskCache';
vi.mock('../api/axios', () => ({ default: { get: vi.fn(), post: vi.fn() } }));

const a = { id: 1, name: 'A', email: 'a@example.test', role: 'USER' };
const b = { id: 2, name: 'B', email: 'b@example.test', role: 'USER' };
const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };

describe('auth identity transitions', () => {
    beforeEach(() => { useAuthStore.getState().logout(); api.get.mockReset(); api.post.mockReset(); });
    afterEach(() => vi.useRealTimers());
    it('로그인과 프로필 변경 후에도 탭 동기화에 필요한 계정 표지만 저장해요', () => {
        useAuthStore.getState().login({ ...a, phone: 'synthetic', profileImage: '/internal', suspendReason: 'private' });
        useAuthStore.getState().updateUser({ ...a, name: 'renamed', termsAgreed: true, status: 'ACTIVE' });
        expect(useAuthStore.getState().user.name).toBe('renamed');
        expect(JSON.parse(localStorage.getItem('auth-storage'))).toEqual({
            version: 1, state: { user: { id: a.id, role: a.role }, isLoggedIn: true },
        });
    });
    it('이전 프로필 저장값을 즉시 축소하고 인증 상태는 서버 응답으로만 복구해요', async () => {
        localStorage.setItem('auth-storage', JSON.stringify({
            version: 0, state: { user: { ...a, role: 'ADMIN' }, isLoggedIn: true, sessionRevision: -1 },
        }));
        await useAuthStore.persist.rehydrate();
        expect(useAuthStore.getState()).toMatchObject({ user: null, isLoggedIn: false });
        expect(JSON.parse(localStorage.getItem('auth-storage'))).toEqual({
            version: 1, state: { user: { id: a.id, role: 'ADMIN' }, isLoggedIn: true },
        });
        const pending = deferred();
        api.get.mockReturnValueOnce(pending.promise);
        const initial = useAuthStore.getState().initializeAuth();
        expect(useAuthStore.getState()).toMatchObject({ user: null, isLoggedIn: false, authRestoring: true });
        expect(JSON.parse(localStorage.getItem('auth-storage')).state.user.id).toBe(a.id);
        pending.resolve({ member: b, refreshPossible: false });
        await initial;
        expect(useAuthStore.getState()).toMatchObject({ user: b, isLoggedIn: true, storedAccount: null });
        expect(JSON.parse(localStorage.getItem('auth-storage')).state.user).toEqual({ id: b.id, role: b.role });
    });
    it('연결이 끊긴 첫 진입에서는 계정을 신뢰하지 않고 연결이 돌아올 때 한 번만 다시 확인해요', async () => {
        vi.useFakeTimers();
        localStorage.setItem('auth-storage', JSON.stringify({ version: 0, state: { user: a, isLoggedIn: true } }));
        await useAuthStore.persist.rehydrate();
        api.get.mockRejectedValue(new Error('offline'));
        const initial = useAuthStore.getState().initializeAuth();
        await vi.advanceTimersByTimeAsync(1600);
        await expect(initial).resolves.toBeNull();
        expect(api.get).toHaveBeenCalledTimes(3);
        expect(useAuthStore.getState()).toMatchObject({ user: null, isLoggedIn: false, authRestoring: false });
        api.get.mockResolvedValueOnce({ member: a, refreshPossible: false });
        window.dispatchEvent(new Event('online'));
        window.dispatchEvent(new Event('online'));
        await vi.waitFor(() => expect(useAuthStore.getState().user).toEqual(a));
        expect(api.get).toHaveBeenCalledTimes(4);
    });
    it('인증 변경이 겹쳐도 모두 끝날 때까지 개인 조회를 보류하고 계정은 유지해요', async () => {
        useAuthStore.getState().login(a);
        const first = deferred(), second = deferred();
        const one = useAuthStore.getState().withAuthTransition(() => first.promise);
        const two = useAuthStore.getState().withAuthTransition(() => second.promise);
        expect(useAuthStore.getState().authRestoring).toBe(true);
        first.resolve('renewed'); await one;
        expect(useAuthStore.getState().authRestoring).toBe(true);
        second.reject(new Error('failed'));
        await expect(two).rejects.toThrow('failed');
        expect(useAuthStore.getState().authRestoring).toBe(false);
        expect(useAuthStore.getState().user).toEqual(a);
    });
    it('기기 등록 선택은 현재 로그인 메모리에만 두고 계정 전환 때 지워요', () => {
        const browserRegistrationReference = 'd'.repeat(64);
        useAuthStore.getState().login(a, { browserRegistrationReference });
        expect(useAuthStore.getState().browserRegistrationReference).toBe(browserRegistrationReference);
        expect(localStorage.getItem('auth-storage')).not.toContain(browserRegistrationReference);
        useAuthStore.getState().updateUser({ ...a, name: 'renamed' });
        expect(useAuthStore.getState().browserRegistrationReference).toBe(browserRegistrationReference);
        useAuthStore.getState().login(b);
        expect(useAuthStore.getState().browserRegistrationReference).toBeNull();
    });

    it('A checkAuth success cannot restore A after B logs in', async () => {
        useAuthStore.getState().login(a);
        const pending = deferred();
        api.get.mockReturnValueOnce(pending.promise);
        const checked = useAuthStore.getState().checkAuth();
        useAuthStore.getState().login(b);
        pending.resolve({ member: a, refreshPossible: false });
        await checked;
        expect(useAuthStore.getState().user).toEqual(b);
    });
    it('A 401 cannot log out B and A success cannot undo logout', async () => {
        useAuthStore.getState().login(a);
        const pending = deferred();
        api.get.mockReturnValueOnce(pending.promise);
        const checked = useAuthStore.getState().checkAuth();
        useAuthStore.getState().login(b);
        pending.reject({ status: 401 });
        await checked;
        expect(useAuthStore.getState().user).toEqual(b);
        const later = deferred();
        api.get.mockReturnValueOnce(later.promise);
        const checkB = useAuthStore.getState().checkAuth();
        useAuthStore.getState().logout();
        later.resolve({ member: b, refreshPossible: false });
        await checkB;
        expect(useAuthStore.getState().user).toBeNull();
    });
    it('same identity refresh keeps its cache but role and login transitions rotate it', async () => {
        useAuthStore.getState().login(a);
        const previous = useAuthStore.getState().sessionRevision;
        api.get.mockResolvedValueOnce({ member: { ...a, name: 'updated' }, refreshPossible: false });
        await useAuthStore.getState().checkAuth();
        expect(useAuthStore.getState().sessionRevision).toBe(previous);
        api.get.mockResolvedValueOnce({ member: { ...a, role: 'BUSINESS' }, refreshPossible: false });
        await useAuthStore.getState().checkAuth();
        expect(useAuthStore.getState().sessionRevision).toBeGreaterThan(previous);
    });

    it('profile refresh is not a login and an old profile cannot replace another account', () => {
        useAuthStore.getState().login(a);
        const previous = useAuthStore.getState().sessionRevision;
        useAuthStore.getState().updateUser({ ...a, name: 'renamed' });
        expect(useAuthStore.getState().sessionRevision).toBe(previous);
        useAuthStore.getState().login(b);
        useAuthStore.getState().updateUser({ ...a, name: 'late A' });
        expect(useAuthStore.getState().user).toEqual(b);
    });

    it('ignores an expired-session event from a previous account', () => {
        useAuthStore.getState().login(a);
        const epoch = currentSession().epoch;
        useAuthStore.getState().login(b);
        window.dispatchEvent(new CustomEvent('reserve:session-expired', { detail: { epoch } }));
        expect(useAuthStore.getState().user).toEqual(b);
        window.dispatchEvent(new CustomEvent('reserve:session-expired', { detail: { epoch: currentSession().epoch } }));
        expect(useAuthStore.getState().user).toBeNull();
        expect(useAuthStore.getState().isLoggingOut).toBe(false);
    });

    it('retries a transient startup failure before showing an anonymous session', async () => {
        vi.useFakeTimers();
        api.get.mockRejectedValueOnce({ status: 503 }).mockResolvedValueOnce({ member: a, refreshPossible: false });

        const initialized = useAuthStore.getState().initializeAuth();
        await vi.waitFor(() => expect(api.get).toHaveBeenCalledTimes(1));
        await vi.advanceTimersByTimeAsync(400);

        await expect(initialized).resolves.toEqual(a);
        expect(api.get).toHaveBeenCalledTimes(2);
        expect(useAuthStore.getState().user).toEqual(a);
    });

    it.each(['logout', 'switch'])('중간에 세션이 바뀌면 초기 인증 재시도를 취소해요 (%s)', async step => {
        vi.useFakeTimers();
        api.get.mockRejectedValueOnce({ status: 503 }).mockResolvedValueOnce({ member: a });
        const initial = useAuthStore.getState().initializeAuth();
        await vi.advanceTimersByTimeAsync(200);
        if (step === 'logout') useAuthStore.getState().logout();
        else useAuthStore.getState().login(b);
        await vi.advanceTimersByTimeAsync(2000);

        await expect(initial).resolves.toBeNull();
        expect(api.get).toHaveBeenCalledTimes(1);
        expect(useAuthStore.getState().user).toEqual(step === 'logout' ? null : b);
        if (step === 'logout') expect(localStorage.getItem('auth-storage')).toBeNull();
        expect(useAuthStore.getState().authRestoring).toBe(false);
    });

    it('anonymous startup uses a neutral session read without probing protected or refresh routes', async () => {
        api.get.mockResolvedValueOnce({ member: null, refreshPossible: false });
        await expect(useAuthStore.getState().initializeAuth()).resolves.toBeNull();
        expect(api.get).toHaveBeenCalledExactlyOnceWith('/api/auth/session', { skipAuthRefresh: true, timeout: 8000 });
        expect(api.post).not.toHaveBeenCalled();
    });
    it('coalesces startup restoration and refreshes only when the server offers that possibility', async () => {
        const probe = deferred();
        api.get.mockReturnValueOnce(probe.promise).mockResolvedValueOnce({ member: a, refreshPossible: false });
        api.post.mockResolvedValueOnce(null);
        const first = useAuthStore.getState().initializeAuth();
        const second = useAuthStore.getState().initializeAuth();
        probe.resolve({ member: null, refreshPossible: true });
        await expect(first).resolves.toEqual(a);
        await expect(second).resolves.toEqual(a);
        expect(api.post).toHaveBeenCalledExactlyOnceWith('/api/auth/refresh', undefined, { skipAuthRefresh: true, timeout: 8000 });
        expect(api.get).toHaveBeenCalledTimes(2);
    });
    it('does not retry when the server confirms that the session expired', async () => {
        api.get.mockRejectedValueOnce({ status: 401 });

        await expect(useAuthStore.getState().initializeAuth()).resolves.toBeNull();

        expect(api.get).toHaveBeenCalledTimes(1);
        expect(useAuthStore.getState().user).toBeNull();
    });
    it('closes the old account immediately on a cross-tab logout without writing the shared auth record', () => {
        useAuthStore.getState().login(a);
        const epoch = currentSession().epoch;
        const cleanup = vi.spyOn(attachmentDisk, 'waitForChatAttachmentCleanup').mockReturnValue(new Promise(() => {}));
        const writes = vi.spyOn(Storage.prototype, 'setItem');
        const wasHidden = document.documentElement.hidden;
        try {
            const logout = new StorageEvent('storage', { key: 'auth-storage', newValue: null });
            window.dispatchEvent(logout);
            window.dispatchEvent(logout);
            expect(currentSession().epoch).toBe(epoch + 1);
            expect(document.documentElement.hidden).toBe(true);
            expect(cleanup).toHaveBeenCalledExactlyOnceWith(a.id);
            expect(writes).not.toHaveBeenCalledWith('auth-storage', expect.anything());
        } finally { document.documentElement.hidden = wasHidden; writes.mockRestore(); cleanup.mockRestore(); }
    });
});
