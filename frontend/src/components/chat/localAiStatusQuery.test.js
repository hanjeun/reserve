import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import api from '../../api/axios';
import useAuthStore from '../../store/useAuthStore';
import localAiStatusQuery, { refreshLocalAiCredits } from './localAiStatusQuery';

vi.mock('../../api/axios', () => ({ default: { get: vi.fn() } }));
vi.mock('../../store/useAuthStore', () => ({ default: { getState: vi.fn() } }));

const session = { user: { id: 7 }, isLoggedIn: true, sessionRevision: 3 };
const initial = { providerName: '테스트 공급사', credits: { fiveHoursUsed: 0, weekUsed: 1 } };
const query = localAiStatusQuery(7, 3);

describe('local AI credit refresh', () => {
    let client;
    beforeEach(() => {
        client = new QueryClient();
        useAuthStore.getState.mockReturnValue(session);
    });
    afterEach(() => {
        client.clear();
        vi.resetAllMocks();
    });

    it('로컬 모델을 준비하는 동안만 상태를 갱신해요', () => {
        const interval = (data, status = 'success') => query.refetchInterval({ state: { data, status } });
        const loading = { pilot: false, localModelLoading: true };
        expect(interval(loading)).toBe(5_000);
        expect(interval({ ...loading, localModelLoading: false })).toBe(false);
        expect(interval({ pilot: false, localModel: 'Qwen3.5 4B' })).toBe(false);
        expect(interval({ ...loading, pilot: true })).toBe(false);
        expect(interval(loading, 'error')).toBe(false);
        vi.stubEnv('DEV', false);
        try { expect(interval(loading)).toBe(false); }
        finally { vi.unstubAllEnvs(); }
    });

    it('refreshes the current balance even when settings stayed open and the cached status is fresh', async () => {
        const updated = { ...initial, credits: { fiveHoursUsed: 0.25, weekUsed: 1.25 } };
        client.setQueryData(query.queryKey, initial);
        api.get.mockResolvedValueOnce(updated);
        const stop = new QueryObserver(client, query).subscribe(() => {});
        try {
            expect(api.get).not.toHaveBeenCalled();
            await refreshLocalAiCredits(client, 7, 3);
            expect(api.get).toHaveBeenCalledExactlyOnceWith('/api/ai/status', { signal: expect.any(AbortSignal) });
            expect(client.getQueryData(query.queryKey)).toEqual(updated);
        } finally { stop(); }
    });

    it.each([
        ['offline', { providerName: null }, {}],
        ['unmetered', { credits: null }, {}],
        ['another member', {}, { user: { id: 8 } }],
        ['new login', {}, { sessionRevision: 4 }],
        ['signing out', {}, { isLoggingOut: true }],
        ['signed out', {}, { isLoggedIn: false }],
        ['restoring a session', {}, { authRestoring: true }],
    ])('skips a refresh for %s', async (_, status, auth) => {
        client.setQueryData(query.queryKey, { ...initial, ...status });
        useAuthStore.getState.mockReturnValue({ ...session, ...auth });
        await refreshLocalAiCredits(client, 7, 3);
        expect(client.getQueryState(query.queryKey).isInvalidated).toBe(false);
        expect(api.get).not.toHaveBeenCalled();
    });
});
