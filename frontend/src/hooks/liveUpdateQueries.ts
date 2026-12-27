import type { Query, QueryClient, QueryKey } from '@tanstack/react-query';
import { apiErrorInfo } from '../utils/errorHandler';
import { listRequestErrorKind } from '../utils/listErrorMessage';
import {
    feedOwn, feedRead, isLiveReadQuery, isReadAccessDenied, matchesKey, queryErrorStatus, reservationRead, storeRead, systemNotificationRead,
} from './queryReadPolicy';

export { clearDeniedQueryData, isLiveReadQuery, isReadAccessDenied, queryErrorStatus } from './queryReadPolicy';

const DOMAINS = ['NEWS', 'WAITING', 'FEED', 'COMMENT', 'LIKE', 'NOTIFICATION', 'STORE', 'REVIEW',
    'FAVORITE', 'RESERVATION', 'SYSTEM_NOTIFICATION', 'SYSTEM_ANNOUNCEMENT'] as const;
const OPERATIONS = ['CREATED', 'UPDATED', 'DELETED', 'INVALIDATED'] as const;
type LiveUpdate = {
    domain: typeof DOMAINS[number];
    operation: typeof OPERATIONS[number];
    epoch: string;
    revision: number;
    eventId: string;
    entityId: number;
    targetType?: 'POST' | 'NEWS' | 'COMMENT' | null;
    parentId?: number | null;
    storeId?: number | null;
};
type Transport = { connected?: boolean; domains?: readonly string[] };
type Row = { id?: number; storeId?: number; status?: string; mine?: boolean; startsAt?: string; endsAt?: string };
type Page = Row & { content?: Row[]; pages?: { content: Row[] }[] };

const page = (query: Query) => query.state?.data as Page | undefined;
const same = (a: unknown, b: unknown) => a != null && b != null && String(a) === String(b);
const affected = (value: unknown, id?: number | null) => !id || same(value, id);
const detailAffected = (query: Query, keyId: unknown, id?: number | null) => affected(keyId, id) || same(page(query)?.id, id);
const forStore = (params: unknown, id?: number | null) => {
    const filter = (params as { storeId?: number | string } | null)?.storeId;
    return !id || !filter || filter === 'ALL' || same(filter, id);
};

// 이벤트의 리비전은 누락 감지용이며 편집 폼의 동시성 버전으로 사용하지 않아요.
function validUpdate(value: unknown): value is LiveUpdate {
    if (!value || typeof value !== 'object') return false;
    const event = value as Partial<LiveUpdate>;
    if (!matchesKey(event.domain, DOMAINS) || !matchesKey(event.operation, OPERATIONS)
        || typeof event.epoch !== 'string' || !event.epoch.length || event.epoch.length > 80
        || typeof event.revision !== 'number' || !Number.isSafeInteger(event.revision) || event.revision < 1
        || event.eventId !== `${event.epoch}:${event.revision}`
        || typeof event.entityId !== 'number' || !Number.isSafeInteger(event.entityId) || event.entityId < 0
        || event.entityId === 0 && event.operation !== 'INVALIDATED'
        || event.targetType != null && !['POST', 'NEWS', 'COMMENT'].includes(event.targetType)) return false;
    for (const id of [event.parentId, event.storeId]) {
        if (id != null && (!Number.isSafeInteger(id) || id < 0)) return false;
    }
    return true;
}

export function parseLiveUpdate(raw: unknown) {
    let event: unknown;
    try { event = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch { return null; }
    return validUpdate(event) ? event : null;
}

const profileReviews = (key: QueryKey) => key[0] === 'feed' && key[1] === 'author' && key[3] === 'reviews';
const hasReview = (rows: Row[] | undefined, id: number) => Boolean(rows?.some(row => same(row.id, id)));
const customerReviewRead = (query: Query, storeId?: number | null) => {
    const key = query.queryKey;
    if (key[0] !== 'reservations' || key[1] !== 'manage' || key[2] !== 'customers') return false;
    if (key[5] === 'detail') return key[8] === 'reviews' && affected(key[6], storeId);
    if (key[5] !== 'list') return false;
    if (key[6] != null || !storeId) return affected(key[6], storeId);
    return query.state?.fetchStatus === 'fetching' || (page(query)?.content?.some(row => same(row.storeId, storeId)) ?? true);
};
const interaction = (key: QueryKey, kind: string) => key[0] === 'feed' && key[1] === 'interactions' && key[2] === kind;

export function liveUpdateMatches(query: Query, event: LiveUpdate) {
    const key = query.queryKey;
    const { domain, entityId: id, parentId, storeId } = event;
    if (domain === 'NEWS') {
        if (event.targetType) return interaction(key, 'status') && key[3] === 'NEWS' && affected(key[4], id)
            || key[0] === 'public-promotions' && (key[1] === 'list' || key[1] === 'detail' && detailAffected(query, key[2], id))
            || key[0] === 'feed' && key[1] === 'posts';
        if (key[0] === 'public-promotions') return key[1] === 'list' || key[1] === 'detail' && detailAffected(query, key[2], id);
        if (key[0] === 'store-news') {
            if (matchesKey(key[1], ['application', 'detail'])) return affected(key[2], id);
            return matchesKey(key[1], ['applications', 'me']) && forStore(key[2], storeId);
        }
        return interaction(key, 'status') && key[3] === 'NEWS' && affected(key[4], id)
            || interaction(key, 'mine') || key[0] === 'feed' && key[1] === 'posts';
    }
    if (domain === 'WAITING') return key[0] === 'waiting-stores'
        || key[0] === 'waiting' && (key[2] === 'my' || affected(key[2], storeId || id));
    if (domain === 'FEED') {
        if (id === 0 && key[0] === 'reviews') return true;
        if (!event.targetType && (interaction(key, 'mine') || interaction(key, 'notifications')
            || interaction(key, 'comments') && affected(key[3], id))) return true;
        if (feedRead(key)) return key[1] !== 'post' || detailAffected(query, key[2], id);
        if (feedOwn(key)) return true;
        return interaction(key, 'status') && key[3] === 'POST' && affected(key[4], id);
    }
    if (domain === 'COMMENT') {
        if (!event.targetType && interaction(key, 'notifications')) return true;
        if (interaction(key, 'comments')) return affected(key[3], parentId);
        if (interaction(key, 'replies')) return true; // 답글의 부모가 현재 페이지 밖으로 이동했을 수 있다.
        if (interaction(key, 'comment')) return detailAffected(query, key[3], id);
        if (interaction(key, 'status')) return key[3] === 'COMMENT' && affected(key[4], id)
            || key[3] === 'POST' && affected(key[4], parentId);
        return feedRead(key) && (key[1] !== 'post' || detailAffected(query, key[2], parentId))
            || interaction(key, 'mine');
    }
    if (domain === 'LIKE') return interaction(key, 'mine')
        || interaction(key, 'status') && (!event.targetType || key[3] === event.targetType) && affected(key[4], id);
    if (domain === 'NOTIFICATION') return interaction(key, 'notifications');
    if (domain === 'SYSTEM_NOTIFICATION' || domain === 'SYSTEM_ANNOUNCEMENT') return systemNotificationRead(key);
    if (domain === 'STORE') {
        if (storeRead(key)) return key[1] !== 'detail' || detailAffected(query, key[2], id);
        return profileReviews(key) || key[0] === 'waiting-stores' || key[0] === 'favorites' && key[1] === 'my'
            || key[0] === 'store-news' && key[1] === 'stores';
    }
    if (domain === 'REVIEW') return profileReviews(key) || customerReviewRead(query, storeId || parentId)
        || key[0] === 'reviews' && (key[1] === 'mine' ? !id || hasReview(page(query)?.content, id) : affected(key[2], storeId || parentId))
        || storeRead(key) && (key[1] !== 'detail' || detailAffected(query, key[2], storeId || parentId));
    if (domain === 'FAVORITE') {
        const filter = key[2] as { favoriteOnly?: boolean; view?: string } | undefined;
        return key[0] === 'favorites' && (key[1] === 'my' || affected(key[2], storeId || id))
            || key[0] === 'feed' && key[1] === 'posts' && (filter?.favoriteOnly || filter?.view === 'favorites');
    }
    if (domain === 'RESERVATION') return reservationRead(key) && (key[1] !== 'manage'
        || forStore(key[2] === 'owned' ? key[3] : key[2], storeId));
    return false;
}

/* 실패한 조회에서 기존 행은 유지하되 빈 캐시를 성공한 빈 결과로 바꾸지 않는다. */
export const isBlockingListReadError = (error: unknown, items?: readonly unknown[] | null) => Boolean(error)
    && (isReadAccessDenied(error) || !items?.length);

/* 한 오류 안내의 재시도에서 실패한 조회만 다시 요청한다. 쓰기 작업은 받지 않는다. */
export const refetchFailedReads = (queries: readonly { isError: boolean; refetch: () => Promise<unknown> }[]) => Promise.allSettled(
    queries.filter(query => query?.isError).map(query => query.refetch()),
);

export const LIVE_UPDATE_DOMAINS = [...DOMAINS];

export function nextNewsBoundary(client: QueryClient, now: number) {
    let next = Infinity;
    for (const query of client.getQueryCache().findAll({ predicate: value => value.isActive()
        && matchesKey(value.queryKey[0], ['public-promotions', 'store-news']) })) {
        const data = page(query);
        const items = [...(Array.isArray(data) ? data : [data]), ...(data?.content || [])];
        for (const item of items) {
            for (const value of [item?.startsAt, item?.endsAt]) {
                const time = Date.parse(value);
                if (time > now && time < next) next = time;
            }
        }
    }
    return Number.isFinite(next) ? next : null;
}

export const isListQueryLoading = (query: { isPending: boolean; isPlaceholderData: boolean }) => query.isPending || query.isPlaceholderData;

const isAuditRead = (query: Query) => query.queryKey[0] === 'store-news'
    && matchesKey(query.queryKey[1], ['applications', 'application']);

/* 신호가 끊겨도 기존 확인 주기를 지키며 방금 끝난 조회와 중복하지 않는다. */
export function liveReadInterval(query: Query, { connected = false, domains = [] }: Transport = {}) {
    if (!isLiveReadQuery(query) || isAuditRead(query)) return null;
    const key = query.queryKey;
    if (systemNotificationRead(key) && key[1] === 'unread') return null;
    if (key[0] === 'waiting' || key[0] === 'waiting-stores') {
        if (connected && (domains.includes('WAITING') || key[0] === 'waiting-stores' && domains.includes('STORE'))) return 60_000;
        return key[0] === 'waiting' && key[2] === 'my' ? 15_000 : 30_000;
    }
    if (connected && domains.includes('STORE') && key[0] === 'stores'
        && matchesKey(key[1], ['list', 'regions'])) return 180_000;
    if (key[0] === 'reservations' && key[1] === 'my'
        && !(connected && domains.includes('RESERVATION'))
        && page(query)?.content?.some(item => item.status === 'PENDING')) return 10_000;
    if (key[0] === 'feed' && key[1] === 'interactions' && key[2] === 'notifications' && key[3] === 'count'
        && !(connected && domains.includes('NOTIFICATION'))) return 30_000;
    return 60_000;
}

const periodicReady = (query: Query) => query.isActive() && query.state.fetchStatus === 'idle'
    && !isReadAccessDenied(query.state.error);
const lastReadAt = (query: Query) => Math.max(query.state.dataUpdatedAt || 0, query.state.errorUpdatedAt || 0);

// 기존 갱신 타이머에서 공개 목록의 첫 통신 실패만 앞당겨요. 성공해야 다시 한 번 허용해요.
const recoveredVersion = new WeakMap<Query, number>();
const canRecoverList = (query: Query) => {
    const [group, name] = query.queryKey;
    const { error, fetchFailureCount, dataUpdateCount } = query.state;
    const failure = apiErrorInfo(error);
    if (!error || fetchFailureCount > 1 || failure?.isStaleSession || failure?.isServiceAdmissionRequired
        || failure?.retryAfterSeconds || recoveredVersion.get(query) === (dataUpdateCount ?? 0)) return false;
    if (!(group === 'waiting-stores' || group === 'stores' && name === 'list'
        || group === 'feed' && name === 'posts' || group === 'public-promotions' && name === 'list')) return false;
    const status = queryErrorStatus(error);
    return status ? [500, 502, 503, 504].includes(status)
        : ['unavailable', 'offline'].includes(listRequestErrorKind(error));
};

function readDelay(query: Query, live: Transport) {
    const normal = liveReadInterval(query, live);
    if (normal == null) return null;
    if (canRecoverList(query)) return 3_000;
    const wait = Number(apiErrorInfo(query.state.error)?.retryAfterSeconds);
    return Number.isFinite(wait) && wait > 0 ? Math.max(normal, wait * 1000) : normal;
}

export function nextLiveRefreshDelay(client: QueryClient, live: Transport, now = Date.now()) {
    let delay = Infinity;
    for (const query of client.getQueryCache().findAll()) {
        const interval = readDelay(query, live);
        if (interval != null && periodicReady(query)) delay = Math.min(delay, lastReadAt(query) + interval - now);
    }
    // 긴 Retry-After가 브라우저의 타이머 범위를 넘으면 깨울 때 남은 시간을 다시 계산해요.
    return Number.isFinite(delay) ? Math.min(2_147_483_647, Math.max(250, delay)) : null;
}

function hasPreviousAuthor(query: Query, event: LiveUpdate) {
    const key = query.queryKey;
    const data = page(query);
    if (profileReviews(key)) return hasReview(data?.content, event.entityId) || query.state.fetchStatus === 'fetching';
    if (customerReviewRead(query, event.storeId)) return true;
    if (key[0] !== 'reviews' || key[1] !== 'store' || !same(key[2], event.storeId)) return false;
    if (key[3] === 'comments') return same(key[4], event.entityId);
    const rows = data?.pages?.flatMap(page => page.content) ?? [];
    const review = rows.find(row => same(row.id, event.entityId));
    return review ? !review.mine : query.state.fetchStatus === 'fetching';
}

/* 진행 중인 조회 뒤에 이벤트가 도착하면 완료 뒤 한 번 더 조회한다. */
export function createLiveQueryRefresh(client: QueryClient, current: () => boolean, live: () => Transport = () => ({})) {
    const following = new Set<string>();
    return (events: readonly LiveUpdate[] = [], all = false, { periodic = false } = {}) => {
        if (!current()) return;
        const matches = (query: Query) => {
            const interval = readDelay(query, live());
            const due = interval != null && periodicReady(query) && Date.now() - lastReadAt(query) >= interval;
            return isLiveReadQuery(query) && (all && (!periodic || due)
                || events.some(event => liveUpdateMatches(query, event)));
        };
        const queries = client.getQueryCache().findAll({ predicate: matches });
        // 익명 전환 전 응답과 진행 중인 조회는 새 공개 범위를 확인할 때까지 재사용하지 않는다.
        const identityChanges = events.filter(event => event.domain === 'REVIEW' && event.operation === 'INVALIDATED' && event.entityId);
        if (identityChanges.length) {
            for (const query of queries) if (identityChanges.some(event => hasPreviousAuthor(query, event))) query.reset();
        }
        void client.invalidateQueries({ predicate: matches, refetchType: 'none' });
        for (const query of queries) {
            if (!query.isActive()) continue;
            const refetch = () => {
                following.delete(query.queryHash);
                if (current() && client.getQueryCache().get(query.queryHash) === query) {
                    if (canRecoverList(query)) recoveredVersion.set(query, query.state.dataUpdateCount ?? 0);
                    void client.refetchQueries({ type: 'active', predicate: value => value === query }, { cancelRefetch: false });
                }
            };
            if (query.state.fetchStatus !== 'idle' && query.promise) {
                if (!following.has(query.queryHash)) {
                    following.add(query.queryHash);
                    void query.promise.then(refetch, refetch);
                }
            } else refetch();
        }
    };
}
