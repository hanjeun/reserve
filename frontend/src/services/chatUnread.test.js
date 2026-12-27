import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import api from '../api/axios';
import { currentSession } from '../api/sessionScope';
import useAuthStore from '../store/useAuthStore';
import chatService from './chatService';

vi.mock('../api/axios', () => ({ default: { get: vi.fn(), post: vi.fn() } }));

const member = { id: 7, email: 'member@example.test', role: 'USER', termsAgreed: true };
const unread = { messages: 3, notifications: 1 };
const empty = { messages: 0, notifications: 0 };
const badge = '/api/chat/unread';
const session = '/api/auth/session';
const paths = () => api.get.mock.calls.map(([url]) => url);

describe('unread session boundary', () => {
    beforeEach(() => {
        useAuthStore.getState().logout();
        api.get.mockReset();
        api.post.mockReset();
    });
    afterEach(() => vi.restoreAllMocks());

    it('skips repeated reads before confirmation and resumes split counts after login', async () => {
        localStorage.setItem('auth-storage', JSON.stringify({ version: 0, state: { user: member, isLoggedIn: true } }));
        await useAuthStore.persist.rehydrate();
        await expect(chatService.getUnread()).resolves.toEqual(empty);
        await expect(chatService.getUnread()).resolves.toEqual(empty);
        expect(api.get).not.toHaveBeenCalled();
        const probe = Promise.withResolvers();
        api.get.mockReturnValueOnce(probe.promise).mockResolvedValueOnce(unread);
        const start = useAuthStore.getState().initializeAuth();
        await expect(chatService.getUnread()).resolves.toEqual(empty);
        expect(paths()).toEqual([session]);
        probe.resolve({ member, refreshPossible: false });
        await start;
        const signal = new AbortController().signal;
        await expect(chatService.getUnread({ signal })).resolves.toEqual(unread);
        expect(api.get).toHaveBeenLastCalledWith(badge, { params: { split: true }, signal });
        expect(paths()).toEqual([session, badge]);
    });

    it.each([{ authRestoring: true }, { isLoggingOut: true }, { user: { ...member, termsAgreed: false } }])(
        'does not issue protected requests during an unsettled session %j', async state => {
            useAuthStore.getState().login(member);
            useAuthStore.setState(state);
            await expect(chatService.getUnread()).resolves.toEqual(empty);
            expect(api.get).not.toHaveBeenCalled();
        });

    it('shares an in-flight session check and suppresses polling after confirmed expiry', async () => {
        useAuthStore.getState().login(member);
        const probe = Promise.withResolvers();
        api.get.mockReturnValueOnce(probe.promise);
        const checking = useAuthStore.getState().checkAuth(true);
        const waiting = chatService.getUnread();
        expect(paths()).toEqual([session]);
        probe.resolve({ member: null, refreshPossible: false });
        await checking;
        await expect(waiting).resolves.toEqual(empty);
        await expect(chatService.getUnread()).resolves.toEqual(empty);
        expect(paths()).toEqual([session]);
        expect(useAuthStore.getState().isLoggedIn).toBe(false);
    });

    it('revalidates after a hidden tab and uses a single refresh before fetching the badge', async () => {
        useAuthStore.getState().login(member);
        const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
        document.dispatchEvent(new Event('visibilitychange'));
        hidden.mockReturnValue(false);
        document.dispatchEvent(new Event('visibilitychange'));
        api.get.mockResolvedValueOnce({ member: null, refreshPossible: true })
            .mockResolvedValueOnce({ member, refreshPossible: false }).mockResolvedValue(unread);
        await expect(chatService.getUnread()).resolves.toEqual(unread);
        await expect(chatService.getUnread()).resolves.toEqual(unread);
        expect(paths()).toEqual([session, session, badge, badge]);
        expect(api.post).toHaveBeenCalledExactlyOnceWith('/api/auth/refresh', undefined, { skipAuthRefresh: true, timeout: 8000 });
    });

    it('keeps the active account during temporary failure and checks it again before resuming', async () => {
        useAuthStore.getState().login(member);
        window.dispatchEvent(new Event('offline'));
        window.dispatchEvent(new Event('online'));
        api.get.mockRejectedValueOnce({ status: 503 }).mockResolvedValueOnce({ member, refreshPossible: false })
            .mockResolvedValueOnce(unread);
        await expect(chatService.getUnread()).rejects.toMatchObject({ status: 503 });
        expect(useAuthStore.getState().user).toEqual(member);
        expect(paths()).toEqual([session]);
        await expect(chatService.getUnread()).resolves.toEqual(unread);
        expect(paths()).toEqual([session, session, badge]);
    });

    it('does not send a pending badge for another account or after the expiry event', async () => {
        useAuthStore.getState().login(member);
        const probe = Promise.withResolvers();
        api.get.mockReturnValueOnce(probe.promise);
        window.dispatchEvent(new Event('offline'));
        const waiting = chatService.getUnread();
        const next = { ...member, id: 8 };
        useAuthStore.getState().login(next);
        probe.resolve({ member, refreshPossible: false });
        await expect(waiting).resolves.toEqual(empty);
        expect(useAuthStore.getState().user).toEqual(next);
        window.dispatchEvent(new CustomEvent('reserve:session-expired', { detail: { epoch: currentSession().epoch } }));
        await expect(chatService.getUnread()).resolves.toEqual(empty);
        expect(paths()).toEqual([session]);
    });
});
