import { QueryCache, QueryClient, QueryObserver } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { reservationKeys } from './queryKeys';
import { retryDirectoryRead } from './queryReadPolicy';
import {
    clearDeniedQueryData, createLiveQueryRefresh, isBlockingListReadError, isLiveReadQuery, liveUpdateMatches,
    liveReadInterval, nextLiveRefreshDelay, nextNewsBoundary, parseLiveUpdate,
} from './liveUpdateQueries';

const clients = [];
const client = options => {
    const value = new QueryClient({ defaultOptions: { queries: { retry: false } }, ...options });
    clients.push(value);
    return value;
};
const query = (...queryKey) => ({ queryKey });
const signal = (values = {}) => ({ eventId: 'server:1', epoch: 'server', revision: 1,
    domain: 'NEWS', entityId: 8, operation: 'UPDATED', ...values });
const deferred = () => {
    let resolve;
    const promise = new Promise(done => { resolve = done; });
    return { promise, resolve };
};
afterEach(() => { clients.forEach(value => value.clear()); clients.length = 0; });

describe('내 가게와 프로필 읽기 복구', () => {
    it('서버 응답 없이 끊긴 조회는 세 번째 요청까지 복구하고 멈춰요', async () => {
        const queryFn = vi.fn().mockRejectedValueOnce(new Error('서버에 연결할 수 없어요.'))
            .mockRejectedValueOnce({ code: 'ERR_NETWORK' }).mockResolvedValueOnce([{ id: 1 }]);
        const data = await client().fetchQuery({ queryKey: ['stores', 'my'], queryFn, retry: retryDirectoryRead, retryDelay: 0 });
        expect(queryFn).toHaveBeenCalledTimes(3);
        expect(data).toEqual([{ id: 1 }]);
        expect(retryDirectoryRead(2, { code: 'ERR_NETWORK' })).toBe(false);
    });

    it('거부·제한·취소·세션 만료는 반복하지 않고 시간 초과와 서버 오류는 한 번만 재시도해요', () => {
        for (const error of [{ status: 429 }, { response: { status: 403 } }, { status: 401 }, { status: 404 },
            { status: 410 }, { status: 422 }, { status: 503, retryAfterSeconds: 3 }, { isStaleSession: true },
            { isServiceAdmissionRequired: true }, { isOverloadRateLimited: true }, { isSessionExpired: true },
            { code: 'ERR_CANCELED' }, { name: 'CanceledError' }, { isReadRateLimited: true }, new DOMException('취소', 'AbortError')]) {
            expect(retryDirectoryRead(0, error)).toBe(false);
        }
        for (const error of [{ status: 502, code: 'ERR_NETWORK' }, { code: 'ETIMEDOUT' }]) {
            expect(retryDirectoryRead(0, error)).toBe(true);
            expect(retryDirectoryRead(1, error)).toBe(false);
        }
    });
});

describe('metadata update routing', () => {
    it('refreshes only customer review histories and rating lists for the changed store', () => {
        const changed = signal({ domain: 'REVIEW', entityId: 31, storeId: 7 });
        const base = reservationKeys.customers(4, 0);
        expect(liveUpdateMatches(query(...base, 'detail', 7, 12, 'reviews', 0), changed)).toBe(true);
        expect(liveUpdateMatches(query(...base, 'detail', 8, 12, 'reviews', 0), changed)).toBe(false);
        expect(liveUpdateMatches(query(...base, 'detail', 7, 12, 'reservations', 0), changed)).toBe(false);
        expect(liveUpdateMatches(query(...base, 'list', 7, '', 1), changed)).toBe(true);
        const all = query(...base, 'list', undefined, '', 1);
        expect(liveUpdateMatches({ ...all, state: { data: { content: [{ storeId: 8 }] } } }, changed)).toBe(false);
        expect(liveUpdateMatches({ ...query('reviews', 'mine', 4, 0), state: { data: { content: [{ id: 31 }] } } }, changed)).toBe(true);
        expect(liveUpdateMatches({ ...query('reviews', 'mine', 7, 0), state: { data: { content: [{ id: 32 }] } } }, changed)).toBe(false);
    });

    it('discards the named association and a late response before retrying a changed review identity', async () => {
        const value = client();
        const history = [...reservationKeys.customers(4, 0), 'detail', 7, 12, 'reviews', 0];
        const profile = ['feed', 'author', 'profile', 'reviews', 0];
        const comments = ['reviews', 'store', 7, 'comments', 31, null, 0];
        const store = ['reviews', 'store', 7];
        const oldData = { content: [{ id: 31, memberName: '이전 계정' }] };
        for (const key of [history, profile, comments]) value.setQueryData(key, oldData);
        value.setQueryData(store, { pages: [oldData], pageParams: [null] });
        const late = deferred();
        const fresh = deferred();
        const read = vi.fn().mockImplementationOnce(() => late.promise).mockImplementationOnce(() => fresh.promise);
        const observer = new QueryObserver(value, { queryKey: history, queryFn: read, staleTime: Infinity, retry: false });
        const stop = observer.subscribe(() => {});
        void observer.refetch();
        createLiveQueryRefresh(value, () => true)([signal({ domain: 'REVIEW', entityId: 31, storeId: 7, operation: 'INVALIDATED' })]);
        expect(read).toHaveBeenCalledTimes(2);
        for (const key of [history, profile, comments, store]) expect(value.getQueryData(key)).toBeUndefined();
        late.resolve(oldData);
        await late.promise;
        expect(value.getQueryData(history)).toBeUndefined();
        fresh.resolve({ content: [] });
        await vi.waitFor(() => expect(value.getQueryData(history)).toEqual({ content: [] }));
        stop();
    });

    it('refreshes reservation notifications and the combined badge without touching human chat or feed', () => {
        const event = signal({ domain: 'SYSTEM_NOTIFICATION', entityId: 0, operation: 'INVALIDATED' });
        expect(parseLiveUpdate(event)).toEqual(event);
        for (const key of [query('chat', 'unread'), query('chat', 'notifications', null)]) {
            expect(liveUpdateMatches(key, event)).toBe(true);
            expect(isLiveReadQuery(key)).toBe(true);
        }
        expect(liveReadInterval(query('chat', 'unread'))).toBeNull();
        for (const key of [query('chat', 'conversations'), query('feed', 'interactions', 'notifications', 'count'),
            query('notification-reservation', 12)]) {
            expect(liveUpdateMatches(key, event)).toBe(false);
        }
    });

    it('matches the owned reservation key against the selected store', () => {
        const event = signal({ domain: 'RESERVATION', storeId: 7 });
        expect(liveUpdateMatches({ queryKey: reservationKeys.managePage({ storeId: 7 }) }, event)).toBe(true);
        expect(liveUpdateMatches({ queryKey: reservationKeys.managePage({ storeId: 9 }) }, event)).toBe(false);
        expect(liveUpdateMatches({ queryKey: reservationKeys.managePage({}) }, event)).toBe(true);
    });
    it('rejects malformed or incompatible signals', () => {
        expect(parseLiveUpdate(JSON.stringify(signal()))).toEqual(signal());
        for (const invalid of ['{', null, signal({ domain: 'PAYMENT' }), signal({ entityId: -1 }),
            signal({ eventId: 'another:1' }), signal({ revision: 1.5 }), signal({ storeId: '7' }),
            signal({ entityId: 0 }), signal({ targetType: 'PAYMENT' }), signal({ epoch: '', eventId: ':1' })]) {
            expect(parseLiveUpdate(invalid)).toBeNull();
        }
    });

    it('uses the real waiting key and the affected store, without querying another board', () => {
        const event = signal({ domain: 'WAITING', entityId: 7, storeId: 7 });
        expect(liveUpdateMatches(query('waiting', 2, 7), event)).toBe(true);
        expect(liveUpdateMatches(query('waiting', 2, 9), event)).toBe(false);
        expect(liveUpdateMatches(query('waiting', 2, 'my', 4), event)).toBe(true);
        expect(liveUpdateMatches(query('waiting-stores', {}), event)).toBe(true);
    });

    it('refreshes the waiting list and the matching public store once for a batch of waiting signals', async () => {
        const value = client();
        const keys = [['waiting-stores', '', 'all', 'ALL', 'recommended', 1],
            ['stores', 'detail', '00000000-0000-4000-8000-000000000007'],
            ['stores', 'detail', '00000000-0000-4000-8000-000000000009']];
        const data = (index, waitingTeams) => {
            const store = { id: index === 2 ? 9 : 7, waitingTeams };
            return index === 0 ? { content: [store] } : store;
        };
        const reads = keys.map((_, index) => vi.fn().mockResolvedValue(data(index, 4)));
        const stops = keys.map((key, index) => {
            value.setQueryData(key, data(index, 2));
            return new QueryObserver(value, { queryKey: key, queryFn: reads[index], staleTime: Infinity }).subscribe(() => {});
        });
        try {
            const refresh = createLiveQueryRefresh(value, () => true);
            const change = signal({ domain: 'STORE', entityId: 7, storeId: 7 });
            refresh([change, { ...change, domain: 'WAITING', eventId: 'server:2', revision: 2 }]);
            await vi.waitFor(() => expect(value.getQueryData(keys[1]).waitingTeams).toBe(4));
            expect(value.getQueryData(keys[0]).content[0].waitingTeams).toBe(4);
            expect(value.getQueryData(keys[2]).waitingTeams).toBe(2);
            expect(reads.map(read => read.mock.calls.length)).toEqual([1, 1, 0]);
        } finally {
            stops.forEach(stop => stop());
        }
    });

    it('refreshes public news counts without making audit-bearing application reads for a like', () => {
        const event = signal({ targetType: 'NEWS' });
        expect(liveUpdateMatches(query('public-promotions', 'detail', 8), event)).toBe(true);
        expect(liveUpdateMatches(query('public-promotions', 'detail', 9), event)).toBe(false);
        const uuidDetail = { queryKey: ['public-promotions', 'detail', '00000000-0000-4000-8000-000000000008'], state: { data: { id: 8 } } };
        expect(liveUpdateMatches(uuidDetail, event)).toBe(true);
        expect(liveUpdateMatches(uuidDetail, { ...event, entityId: 9 })).toBe(false);
        expect(liveUpdateMatches(query('store-news', 'application', 8), event)).toBe(false);
        expect(liveUpdateMatches(query('store-news', 'applications', {}), event)).toBe(false);
        expect(liveUpdateMatches(query('store-news', 'application', 8), signal())).toBe(true);
    });

    it('refreshes saved-feed membership and removes unavailable liked content and notifications', () => {
        expect(liveUpdateMatches(query('feed', 'posts', { favoriteOnly: true }), signal({ domain: 'FAVORITE' }))).toBe(true);
        const removed = signal({ domain: 'FEED', operation: 'DELETED' });
        expect(liveUpdateMatches(query('feed', 'interactions', 'mine', {}), removed)).toBe(true);
        expect(liveUpdateMatches(query('feed', 'interactions', 'notifications', 'count'), removed)).toBe(true);
        expect(liveUpdateMatches(query('feed', 'interactions', 'comments', 9), removed)).toBe(false);
        // 검수의 UPDATED는 내용을 숨길 수 있으며 targetType만 있는 신호는 건수 갱신이다.
        for (const domain of ['FEED', 'COMMENT']) {
            const changed = signal({ domain });
            expect(liveUpdateMatches(query('feed', 'interactions', 'notifications', 'count'), changed)).toBe(true);
            expect(liveUpdateMatches(query('feed', 'interactions', 'notifications', 'count'), { ...changed, targetType: 'POST' })).toBe(false);
        }
        expect(liveUpdateMatches(query('feed', 'interactions', 'mine', {}), signal({ domain: 'FEED' }))).toBe(true);
    });

    it('never refreshes edit forms, QR issuance, payment, statistics or general admin audit queries', () => {
        for (const key of [
            ['stores', 'detail', 8, 'edit'], ['reservations', 'qrToken', 8], ['reservations', 'calendar', 8, '2026-10'],
            ['payments', 'status', 8], ['stores', 'statistics', 8, 'month'], ['admin', 'auditLogs'],
            ['admin', 'feed', 'comment-report', 8], ['store-news', 'config'],
            ['feed', 'me', 'profile'],
        ]) expect(isLiveReadQuery({ queryKey: key }), String(key)).toBe(false);
        expect(liveUpdateMatches(query('feed', 'me', 'profile'), signal({ domain: 'FEED' }))).toBe(false);
        expect(liveUpdateMatches(query('feed', 'me', 'posts', {}), signal({ domain: 'FEED' }))).toBe(true);
    });
});

describe('read freshness and private-cache boundaries', () => {
    it('retains the short fallback periods only for the supported list and connection state', () => {
        const item = (key, data = {}) => ({ queryKey: key, state: { data } });
        expect(liveReadInterval(item(['waiting', 1, 'my', 7]))).toBe(15_000);
        expect(liveReadInterval(item(['waiting', 1, 7]))).toBe(30_000);
        expect(liveReadInterval(item(['waiting-stores', '']))).toBe(30_000);
        expect(liveReadInterval(item(['reservations', 'my', {}], { content: [{ status: 'PENDING' }] }))).toBe(10_000);
        expect(liveReadInterval(item(['waiting', 1, 'my', 7]), { connected: true, domains: ['WAITING'] })).toBe(60_000);
        expect(liveReadInterval(item(['waiting-stores', '']), { connected: true, domains: ['STORE'] })).toBe(60_000);
        expect(liveReadInterval(item(['waiting', 1, 'my', 7]), { connected: true, domains: ['STORE'] })).toBe(15_000);
        expect(liveReadInterval(item(['stores', 'list', {}]), { connected: true, domains: ['STORE'] })).toBe(180_000);
        expect(liveReadInterval(item(['stores', 'regions']), { connected: true, domains: ['STORE'] })).toBe(180_000);
        expect(liveReadInterval(item(['stores', 'list', {}]), { connected: true, domains: ['NEWS'] })).toBe(60_000);
        expect(liveReadInterval(item(['reservations', 'my', {}], { content: [] }))).toBe(60_000);
        for (const key of [['admin', 'auditLogs'], ['store-news', 'application', 8], ['reservations', 'qrToken', 7]]) {
            expect(liveReadInterval(item(key))).toBeNull();
        }
    });

    it('schedules from the last response and does not fetch a fresh cache for a periodic tick', async () => {
        const value = client(), key = ['waiting', 1, 'my', 7];
        const now = Date.now(), clock = vi.spyOn(Date, 'now').mockReturnValue(now);
        const read = vi.fn().mockResolvedValue({ content: [] });
        value.setQueryData(key, { content: [] }, { updatedAt: now - 14_000 });
        const stop = new QueryObserver(value, { queryKey: key, queryFn: read, staleTime: Infinity }).subscribe(() => {});
        try {
            expect(nextLiveRefreshDelay(value, {})).toBe(1000);
            const refresh = createLiveQueryRefresh(value, () => true);
            refresh([], true, { periodic: true });
            expect(read).not.toHaveBeenCalled();
            clock.mockReturnValue(now + 1001);
            refresh([], true, { periodic: true });
            await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));
            await vi.waitFor(() => expect(value.getQueryState(key).fetchStatus).toBe('idle'));
            expect(nextLiveRefreshDelay(value, {})).toBe(15_000);
        } finally { stop(); clock.mockRestore(); }
    });

    it('caps the timer without shortening the server retry deadline', () => {
        const now = Date.now();
        const query = {
            queryKey: ['waiting-stores'], isActive: () => true,
            state: { error: { status: 503, retryAfterSeconds: 3_000_000 }, errorUpdatedAt: now, fetchStatus: 'idle' },
        };
        const cache = { getQueryCache: () => ({ findAll: () => [query] }) };
        expect(nextLiveRefreshDelay(cache, {}, now)).toBe(2_147_483_647);
        expect(nextLiveRefreshDelay(cache, {}, now + 2_147_483_647)).toBe(852_516_353);
    });

    it('does not queue a second read for a passive timer during an existing request', async () => {
        const value = client(), first = deferred(), key = ['waiting', 1, 'my', 7];
        value.setQueryData(key, { content: [] }, { updatedAt: Date.now() - 60_000 });
        const read = vi.fn(() => first.promise);
        const stop = new QueryObserver(value, { queryKey: key, queryFn: read }).subscribe(() => {});
        try {
            expect(read).toHaveBeenCalledTimes(1);
            createLiveQueryRefresh(value, () => true)([], true, { periodic: true });
            first.resolve({ content: [] });
            await vi.waitFor(() => expect(value.getQueryState(key).fetchStatus).toBe('idle'));
            expect(read).toHaveBeenCalledTimes(1);
        } finally { stop(); }
    });
    it.each([
        [undefined, undefined, false], [undefined, [], false], [undefined, [{ id: 7 }], false],
        [{ status: 503 }, undefined, true], [{ status: 503 }, [], true], [{ status: 503 }, [{ id: 7 }], false],
        [{ response: { status: 401 } }, [{ id: 7 }], true], [{ status: 403 }, [{ id: 7 }], true],
        [{ status: 404 }, [{ id: 7 }], true], [{ status: 410 }, [{ id: 7 }], true],
    ])('distinguishes failed empty reads from cached rows without changing successful emptiness (%#)', (error, items, expected) => {
        expect(isBlockingListReadError(error, items)).toBe(expected);
    });

    it('keeps audit-bearing benefit reads out of periodic polling but preserves targeted events and reconnect reconciliation', async () => {
        const value = client();
        const keys = [
            ['public-promotions', 'list', {}],
            ['store-news', 'applications', { state: 'PENDING' }],
            ['store-news', 'application', 8],
            ['store-news', 'application', 9],
        ];
        const reads = keys.map(() => vi.fn().mockResolvedValue({ revision: 2 }));
        const stops = keys.map((key, index) => {
            value.setQueryData(key, { revision: 1 }, { updatedAt: Date.now() - 60_001 });
            return new QueryObserver(value, { queryKey: key, queryFn: reads[index], staleTime: Infinity }).subscribe(() => {});
        });
        const refresh = createLiveQueryRefresh(value, () => true);
        try {
            refresh([], true, { periodic: true });
            await vi.waitFor(() => expect(reads[0]).toHaveBeenCalledTimes(1));
            for (let index = 1; index < keys.length; index++) {
                expect(reads[index]).not.toHaveBeenCalled();
                expect(value.getQueryState(keys[index]).isInvalidated).toBe(false);
                expect(value.getQueryData(keys[index])).toEqual({ revision: 1 });
            }

            // 주기 갱신과 같은 배치의 수정도 해당 리뷰를 갱신한다.
            refresh([signal()], true, { periodic: true });
            await vi.waitFor(() => expect(value.getQueryData(keys[2])).toEqual({ revision: 2 }));
            expect(reads[2]).toHaveBeenCalledTimes(1);
            expect(reads[1]).toHaveBeenCalledTimes(1);
            expect(reads[3]).not.toHaveBeenCalled();

            refresh([], true);
            await vi.waitFor(() => {
                expect(reads[3]).toHaveBeenCalledTimes(1);
                expect(reads[1]).toHaveBeenCalledTimes(2);
                expect(reads[2]).toHaveBeenCalledTimes(2);
            });
        } finally { stops.forEach(stop => stop()); }
    });

    it.each([401, 403, 404, 410])('removes inaccessible entity data on %s without resetting the error or retrying', async status => {
        const value = client({ queryCache: new QueryCache({ onError: clearDeniedQueryData }) });
        const key = ['feed', 'post', 8];
        value.setQueryData(key, { body: 'formerly visible' });
        const read = vi.fn().mockRejectedValue({ response: { status } });
        const observer = new QueryObserver(value, { queryKey: key, queryFn: read, enabled: false });
        const stop = observer.subscribe(() => {});
        await observer.refetch();
        expect(value.getQueryData(key)).toBeUndefined();
        expect(value.getQueryState(key).status).toBe('error');
        expect(value.getQueryState(key).error.response.status).toBe(status);
        expect(read).toHaveBeenCalledTimes(1);
        stop();
    });

    it('retains existing data for a transient server failure', async () => {
        const value = client({ queryCache: new QueryCache({ onError: clearDeniedQueryData }) });
        const key = ['stores', 'list', {}];
        value.setQueryData(key, { content: [{ id: 7 }] });
        await value.fetchQuery({ queryKey: key, queryFn: async () => { throw { status: 503 }; } }).catch(() => {});
        expect(value.getQueryData(key)).toEqual({ content: [{ id: 7 }] });
        expect(value.getQueryState(key).status).toBe('error');
    });

    it.each([404, 410])('discards an unavailable QR token on %s without issuing a replacement automatically', async status => {
        const value = client({ queryCache: new QueryCache({ onError: clearDeniedQueryData }) });
        const key = ['reservations', 'qrToken', 8];
        value.setQueryData(key, { token: 'old-token' });
        const read = vi.fn().mockRejectedValue({ status });
        await value.fetchQuery({ queryKey: key, queryFn: read }).catch(() => {});
        expect(value.getQueryData(key)).toBeUndefined();
        expect(read).toHaveBeenCalledTimes(1);
        createLiveQueryRefresh(value, () => true)([], true);
        expect(read).toHaveBeenCalledTimes(1);
    });

    it('reads again after an already running request so a mid-request signal is not lost', async () => {
        const value = client(), first = deferred();
        const read = vi.fn().mockImplementationOnce(() => first.promise).mockResolvedValue({ id: 8, version: 2 });
        const key = ['feed', 'post', 8];
        value.setQueryData(key, { id: 8, version: 0 });
        const observer = new QueryObserver(value, { queryKey: key, queryFn: read });
        const stop = observer.subscribe(() => {});
        expect(read).toHaveBeenCalledTimes(1);
        const refresh = createLiveQueryRefresh(value, () => true);
        refresh([signal({ domain: 'FEED' })]);
        refresh([signal({ domain: 'FEED', revision: 2, eventId: 'server:2' })]);
        expect(read).toHaveBeenCalledTimes(1);
        first.resolve({ id: 8, version: 1 });
        await vi.waitFor(() => expect(value.getQueryData(key)).toEqual({ id: 8, version: 2 }));
        expect(read).toHaveBeenCalledTimes(2);
        stop();
    });

    it('does not start a deferred follow-up after the account scope has changed', async () => {
        const value = client(), first = deferred();
        let current = true;
        const read = vi.fn(() => first.promise);
        const observer = new QueryObserver(value, { queryKey: ['feed', 'post', 8], queryFn: read });
        const stop = observer.subscribe(() => {});
        createLiveQueryRefresh(value, () => current)([signal({ domain: 'FEED' })]);
        current = false;
        first.resolve({ id: 8 });
        await first.promise;
        await new Promise(done => setTimeout(done, 0));
        expect(read).toHaveBeenCalledTimes(1);
        stop();
    });

    it('schedules only the next future boundary of active news reads', () => {
        const value = client();
        const now = Date.parse('2026-10-15T09:00:00Z');
        const key = ['public-promotions', 'list', {}];
        value.setQueryData(key, { content: [{ endsAt: '2026-10-15T10:00:00Z' },
            { startsAt: '2026-10-15T09:30:00Z', endsAt: '2026-10-15T11:00:00Z' }] });
        value.setQueryData(['store-news', 'detail', 2], { endsAt: '2026-10-15T09:05:00Z' });
        const observer = new QueryObserver(value, { queryKey: key, queryFn: vi.fn(), staleTime: Infinity });
        const stop = observer.subscribe(() => {});
        expect(nextNewsBoundary(value, now)).toBe(Date.parse('2026-10-15T09:30:00Z'));
        stop();
        expect(nextNewsBoundary(value, now)).toBeNull();
    });
});
