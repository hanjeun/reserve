import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import useAuthStore from './useAuthStore';
import api from '../api/axios';
import { currentSession } from '../api/sessionScope';
import { refreshSessionOnce, writeSessionCookies } from '../api/sessionRefresh';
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

    it('keeps settings saved while multiple callers shared an older session read', async () => {
        const pending = deferred();
        const account = { ...a, marketingAgreed: true, emailNotificationEnabled: true, locationAddress: 'old' };
        useAuthStore.getState().login(account);
        api.get.mockReturnValueOnce(pending.promise);
        const first = useAuthStore.getState().checkAuth(true);
        useAuthStore.getState().updateUser({ ...account, name: 'new', marketingAgreed: false, locationAddress: 'new' });
        const second = useAuthStore.getState().checkAuth(true);
        pending.resolve({ member: { ...account, locationAddressDetail: 'old detail', emailNotificationEnabled: false, status: 'ACTIVE' } });
        const expected = { ...account, name: 'new', marketingAgreed: false, locationAddress: 'new', emailNotificationEnabled: false, status: 'ACTIVE' };
        expect(await first).toEqual(expected);
        expect(await second).toEqual(expected);
        expect(api.get).toHaveBeenCalledTimes(1);
        expect(useAuthStore.getState().user).toEqual(expected);

        api.get.mockResolvedValueOnce({ member: account });
        expect(await useAuthStore.getState().checkAuth(true)).toEqual(account);
    });

    it.each([
        ['marketingAgreed', true], ['emailNotificationEnabled', false], ['name', 'intermediate'], ['locationAddress', 'other'],
    ])('keeps the final save to %s when it returns to the starting value during a shared read', async (field, value) => {
        const account = { ...a, marketingAgreed: false, emailNotificationEnabled: true, locationAddress: 'initial',
            locationAddressDetail: 'initial detail' };
        const auth = useAuthStore.getState();
        auth.login(account);
        const pending = deferred();
        api.get.mockReturnValueOnce(pending.promise);
        const first = auth.checkAuth(true);
        const intermediate = { ...account, [field]: value };
        auth.updateUser(intermediate);
        const second = auth.checkAuth(true);
        auth.updateUser({ ...account });
        const received = { ...intermediate, locationAddressDetail: 'server detail', profileImage: '/latest', status: 'ACTIVE' };
        pending.resolve({ member: received });
        const expected = { ...received, [field]: account[field],
            locationAddressDetail: field === 'locationAddress' ? account.locationAddressDetail : received.locationAddressDetail };
        expect(await first).toEqual(expected);
        expect(await second).toEqual(expected);
        expect(useAuthStore.getState().user).toEqual(expected);
        expect(api.get).toHaveBeenCalledTimes(1);
        api.get.mockResolvedValueOnce({ member: received });
        expect(await auth.checkAuth(true)).toEqual(received);
    });

    it('keeps completed social agreements without masking unrelated server changes', async () => {
        const pending = deferred();
        const auth = useAuthStore.getState();
        const account = { ...a, termsAgreed: false, marketingAgreed: false };
        auth.login(account);
        api.get.mockReturnValueOnce(pending.promise);
        const read = auth.checkAuth(true);
        auth.updateUser({ ...account, termsAgreed: true, marketingAgreed: true });
        const received = { ...account, name: 'new', emailNotificationEnabled: true };
        pending.resolve({ member: received });
        expect(await read).toEqual({ ...received, termsAgreed: true, marketingAgreed: true });
    });

    it('does not carry saved fields over a failed read or into a new login with the same id', async () => {
        const auth = useAuthStore.getState();
        const account = { ...a, marketingAgreed: false };
        auth.login(account);
        const failed = deferred();
        api.get.mockReturnValueOnce(failed.promise);
        const first = auth.checkAuth(true);
        auth.updateUser({ ...account, marketingAgreed: true });
        failed.reject({ status: 503 });
        expect(await first).toBeNull();
        expect(useAuthStore.getState().user.marketingAgreed).toBe(true);
        api.get.mockResolvedValueOnce({ member: account });
        expect(await auth.checkAuth(true)).toEqual(account);

        const pending = deferred();
        api.get.mockReturnValueOnce(pending.promise);
        const old = auth.checkAuth(true);
        auth.updateUser({ ...account, marketingAgreed: true });
        const next = { ...account, name: 'new session' };
        auth.login(next);
        pending.resolve({ member: { ...account, marketingAgreed: true } });
        expect(await old).toBeNull();
        expect(useAuthStore.getState().user).toEqual(next);
    });

    it.each(['profile', 'anonymous', 'expired'])('keeps logout pending when a %s session probe settles', async result => {
        useAuthStore.getState().login(a);
        const revision = useAuthStore.getState().sessionRevision;
        const pending = deferred();
        api.get.mockReturnValueOnce(pending.promise);
        const refresh = useAuthStore.getState().checkAuth(true);
        useAuthStore.getState().setLoggingOut(true);
        if (result === 'expired') pending.reject({ status: 401 });
        else pending.resolve({ member: result === 'profile' ? { ...a, name: 'late' } : null });
        expect(await refresh).toBeNull();
        expect(await useAuthStore.getState().checkAuth(true)).toBeNull();
        expect(api.get).toHaveBeenCalledTimes(1);
        expect(useAuthStore.getState()).toMatchObject({ isLoggingOut: true, sessionRevision: revision, user: a });
        useAuthStore.getState().logout();
        expect(useAuthStore.getState()).toMatchObject({ isLoggingOut: false, user: null });
    });

    it('keeps a pending logout when a profile update arrives', () => {
        useAuthStore.getState().login(a);
        useAuthStore.getState().setLoggingOut(true);
        useAuthStore.getState().updateUser({ ...a, name: 'late' });
        expect(useAuthStore.getState()).toMatchObject({ isLoggingOut: true, user: a });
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

    it.each([
        [8000, [8000]],
        [5100, [8000, 2500]],
        [20, [8000, 7580, 6360]],
    ])('첫 세션 조회와 재시도가 8초를 나눠 써요 (첫 실패 %dms)', async (elapsed, timeouts) => {
        vi.useFakeTimers();
        const started = Date.now();
        api.get.mockImplementation((_url, { timeout }) => new Promise((_, reject) => {
            const delay = api.get.mock.calls.length < timeouts.length ? elapsed : timeout;
            setTimeout(() => reject({ status: 503 }), delay);
        }));
        const initial = useAuthStore.getState().initializeAuth().then(() => Date.now() - started);
        await vi.advanceTimersByTimeAsync(30_000);
        expect(await initial).toBe(8000);
        expect(api.get.mock.calls.map(([, config]) => config.timeout)).toEqual(timeouts);
        expect(api.post).not.toHaveBeenCalled();
    });
    it.each(['first', 'retry', 'confirm'])('취소를 무시하는 %s 조회도 첫 진입 8초에 종료하고 늦은 응답은 버려요', async phase => {
        vi.useFakeTimers();
        const stalled = deferred(), refresh = deferred(), next = deferred();
        if (phase === 'retry') api.get.mockRejectedValueOnce({ status: 503 });
        if (phase === 'confirm') {
            api.get.mockResolvedValueOnce({ member: null, refreshPossible: true });
            api.post.mockReturnValueOnce(refresh.promise);
        }
        api.get.mockReturnValueOnce(stalled.promise).mockReturnValueOnce(next.promise);
        const initial = useAuthStore.getState().initializeAuth();
        await vi.advanceTimersByTimeAsync(6000);
        if (phase === 'confirm') refresh.resolve(null);
        await vi.advanceTimersByTimeAsync(1999);
        const { signal, timeout } = api.get.mock.calls.at(-1)[1];
        expect(timeout).toBe({ first: 8000, retry: 7600, confirm: 2000 }[phase]);
        expect(signal.aborted).toBe(false);
        expect(useAuthStore.getState().authRestoring).toBe(true);
        await vi.advanceTimersByTimeAsync(1);
        expect(signal.aborted).toBe(true);
        expect(useAuthStore.getState()).toMatchObject({ authRestoring: false, startupFailure: { retryAt: 0 } });
        await expect(initial).resolves.toBeNull();

        const recovery = useAuthStore.getState().initializeAuth();
        stalled.resolve({ member: a });
        await vi.advanceTimersByTimeAsync(0);
        expect(useAuthStore.getState()).toMatchObject({ user: null, authRestoring: true });
        next.resolve({ member: b });
        await expect(recovery).resolves.toEqual(b);
        expect(useAuthStore.getState()).toMatchObject({ user: b, startupFailure: null, authRestoring: false });
        expect(api.post).toHaveBeenCalledTimes(phase === 'confirm' ? 1 : 0);
        expect(api.get).toHaveBeenCalledTimes(phase === 'first' ? 2 : 3);
        expect(vi.getTimerCount()).toBe(0);
    });
    it('일반 세션 조회에는 첫 진입 시한이나 취소 신호를 추가하지 않아요', async () => {
        vi.useFakeTimers();
        const read = deferred();
        api.get.mockReturnValueOnce(read.promise);
        const pending = useAuthStore.getState().checkAuth(true, { timeout: 8000 });
        expect(api.get).toHaveBeenCalledExactlyOnceWith('/api/auth/session', { skipAuthRefresh: true, timeout: 8000 });
        expect(vi.getTimerCount()).toBe(0);
        read.resolve({ member: a });
        await expect(pending).resolves.toEqual(a);
    });
    it.each([{ status: 429 }, { status: 503, retryAfterSeconds: 30 }, { name: 'AbortError' }])(
        '제한·취소된 세션 확인을 반복하거나 로그인된 계정을 지우지 않아요 (%j)', async failure => {
            vi.useFakeTimers();
            useAuthStore.getState().login(a);
            api.get.mockRejectedValue(failure);
            const initial = useAuthStore.getState().initializeAuth();
            await vi.advanceTimersByTimeAsync(2000);
            await expect(initial).resolves.toBeNull();
            expect(api.get).toHaveBeenCalledTimes(1);
            expect(useAuthStore.getState()).toMatchObject({ user: a, isLoggedIn: true, authRestoring: false });
        });
    it.each(['refresh', 'confirm'])('재발급 이후 %s 실패로 쿠키 쓰기를 반복하지 않아요', async phase => {
        vi.useFakeTimers();
        api.get.mockResolvedValue({ member: null, refreshPossible: true });
        if (phase === 'refresh') api.post.mockRejectedValue({ status: 503 });
        else api.get.mockResolvedValueOnce({ member: null, refreshPossible: true }).mockRejectedValue({ status: 503 });
        const initial = useAuthStore.getState().initializeAuth();
        await vi.advanceTimersByTimeAsync(5000);
        await expect(initial).resolves.toBeNull();
        expect(api.post).toHaveBeenCalledTimes(1);
        expect(api.get).toHaveBeenCalledTimes(phase === 'refresh' ? 1 : 2);
    });

    it.each([true, false])('잠금 대기 시간만 제한하고 시작한 재발급은 끝까지 기다려요 (잠금 획득 %s)', async granted => {
        vi.useFakeTimers();
        const refresh = deferred();
        const request = vi.fn((_name, { signal }, write) => granted ? write() : new Promise((_, reject) => {
            signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        }));
        vi.stubGlobal('navigator', { locks: { request } });
        try {
            const first = deferred();
            api.get.mockReturnValueOnce(first.promise).mockResolvedValueOnce({ member: a });
            api.post.mockReturnValueOnce(refresh.promise);
            const initial = useAuthStore.getState().initializeAuth();
            await vi.advanceTimersByTimeAsync(6000);
            first.resolve({ member: null, refreshPossible: true });
            await vi.advanceTimersByTimeAsync(1999);
            expect(useAuthStore.getState().authRestoring).toBe(true);
            await vi.advanceTimersByTimeAsync(1);
            expect(request).toHaveBeenCalledTimes(1);
            expect(api.post).toHaveBeenCalledTimes(granted ? 1 : 0);
            expect(useAuthStore.getState().authRestoring).toBe(granted);
            refresh.resolve(null);
            await expect(initial).resolves.toBeNull();
            expect(api.get).toHaveBeenCalledTimes(1);
            expect(useAuthStore.getState().startupFailure).toBeTruthy();
            await expect(useAuthStore.getState().initializeAuth()).resolves.toEqual(a);
            expect(api.post).toHaveBeenCalledTimes(granted ? 1 : 0);
        } finally { vi.unstubAllGlobals(); }
    });

    it.each(['read', 'lock'])('타이머보다 먼저 %s 대기 시한이 지나도 재발급을 시작하지 않아요', async phase => {
        vi.useFakeTimers();
        const expire = () => vi.setSystemTime(Date.now() + 8000);
        const request = vi.fn((_name, _options, write) => { expire(); return write(); });
        vi.stubGlobal('navigator', { locks: { request } });
        try {
            const first = deferred();
            api.get.mockReturnValueOnce(first.promise);
            const initial = useAuthStore.getState().initializeAuth();
            if (phase === 'read') expire();
            first.resolve({ member: null, refreshPossible: true });
            await expect(initial).resolves.toBeNull();
            expect(request).toHaveBeenCalledTimes(phase === 'lock' ? 1 : 0);
            expect(api.post).not.toHaveBeenCalled();
            expect(useAuthStore.getState().startupFailure).toBeTruthy();
        } finally { vi.unstubAllGlobals(); }
    });

    it.each([writeSessionCookies, refreshSessionOnce])('앞선 %s 대기를 끝내도 진행 중인 쓰기를 취소하거나 뒤늦게 재발급하지 않아요', async write => {
        vi.useFakeTimers();
        const other = deferred();
        const pending = write(currentSession().epoch, () => other.promise);
        api.get.mockResolvedValueOnce({ member: null, refreshPossible: true });
        const initial = useAuthStore.getState().initializeAuth();
        await vi.advanceTimersByTimeAsync(8000);
        expect(useAuthStore.getState()).toMatchObject({ authRestoring: false, startupFailure: { retryAt: 0 } });
        await expect(initial).resolves.toBeNull();
        other.resolve('ok');
        await expect(pending).resolves.toBe('ok');
        await vi.advanceTimersByTimeAsync(0);
        expect(api.post).not.toHaveBeenCalled();
        expect(api.get).toHaveBeenCalledTimes(1);
    });

    it('재발급은 8초를 보장하고 확인 조회는 남은 시간만 사용해요', async () => {
        vi.useFakeTimers();
        const first = deferred(), refresh = deferred();
        api.get.mockReturnValueOnce(first.promise).mockResolvedValueOnce({ member: a });
        api.post.mockReturnValueOnce(refresh.promise);
        const initial = useAuthStore.getState().initializeAuth();
        await vi.advanceTimersByTimeAsync(6000);
        first.resolve({ member: null, refreshPossible: true });
        await vi.advanceTimersByTimeAsync(1200);
        expect(api.post).toHaveBeenCalledExactlyOnceWith('/api/auth/refresh', undefined, { skipAuthRefresh: true, timeout: 8000 });
        refresh.resolve(null);
        await expect(initial).resolves.toEqual(a);
        expect(api.get).toHaveBeenLastCalledWith('/api/auth/session', {
            skipAuthRefresh: true, timeout: 800, signal: expect.any(AbortSignal),
        });
    });

    it('서버 제한 중 복귀·재시도에는 계정 표지를 유지하고 다시 로그인하면 제한을 지워요', async () => {
        vi.useFakeTimers();
        useAuthStore.setState({ storedAccount: { id: a.id, role: a.role } });
        api.get.mockRejectedValueOnce({ status: 503, retryAfterSeconds: 30 });
        await useAuthStore.getState().initializeAuth();
        window.dispatchEvent(new Event('online'));
        await useAuthStore.getState().initializeAuth();
        expect(api.get).toHaveBeenCalledTimes(1);
        expect(JSON.parse(localStorage.getItem('auth-storage')).state.user.id).toBe(a.id);
        useAuthStore.getState().login(b);
        expect(useAuthStore.getState()).toMatchObject({ startupFailure: null, user: b, isLoggedIn: true });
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
        expect(api.get).toHaveBeenCalledExactlyOnceWith('/api/auth/session', {
            skipAuthRefresh: true, timeout: 8000, signal: expect.any(AbortSignal),
        });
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
