import { listRequestErrorKind } from '../utils/listErrorMessage';

const DOMAINS = new Set(['NEWS', 'WAITING', 'FEED', 'COMMENT', 'LIKE', 'NOTIFICATION', 'STORE', 'REVIEW', 'FAVORITE', 'RESERVATION', 'SYSTEM_NOTIFICATION', 'SYSTEM_ANNOUNCEMENT']);
const OPERATIONS = new Set(['CREATED', 'UPDATED', 'DELETED', 'INVALIDATED']);
const same = (a, b) => a != null && b != null && String(a) === String(b);
const affected = (value, id) => !id || same(value, id);
const detailAffected = (query, keyId, id) => affected(keyId, id) || same(query.state?.data?.id, id);
const forStore = (params, id) => !id || !params?.storeId || params.storeId === 'ALL' || same(params.storeId, id);

/* 이벤트는 식별자만 전달하며 정본 데이터·폼의 동시성 버전으로 사용하지 않는다. */
export function parseLiveUpdate(raw) {
    let event;
    try { event = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch { return null; }
    if (!event || !DOMAINS.has(event.domain) || !OPERATIONS.has(event.operation)
        || typeof event.epoch !== 'string' || !event.epoch.length || event.epoch.length > 80
        || !Number.isSafeInteger(event.revision) || event.revision < 1
        || event.eventId !== `${event.epoch}:${event.revision}`
        || !Number.isSafeInteger(event.entityId) || event.entityId < 0
        || event.entityId === 0 && event.operation !== 'INVALIDATED'
        || event.targetType != null && !['POST', 'NEWS', 'COMMENT'].includes(event.targetType)) return null;
    for (const key of ['parentId', 'storeId']) {
        if (event[key] != null && (!Number.isSafeInteger(event[key]) || event[key] < 0)) return null;
    }
    return event;
}

const feedRead = key => key[0] === 'feed' && ['posts', 'post', 'author', 'regions'].includes(key[1]);
const feedOwn = key => key[0] === 'feed' && key[1] === 'me' && key[2] === 'posts';
const profileReviews = key => key[0] === 'feed' && key[1] === 'author' && key[3] === 'reviews';
const hasReview = (rows, id) => rows?.some(row => same(row.id, id));
const customerReviewRead = (query, storeId) => {
    const key = query.queryKey;
    if (key[0] !== 'reservations' || key[1] !== 'manage' || key[2] !== 'customers') return false;
    if (key[5] === 'detail') return key[8] === 'reviews' && affected(key[6], storeId);
    if (key[5] !== 'list') return false;
    if (key[6] != null || !storeId) return affected(key[6], storeId);
    return query.state?.fetchStatus === 'fetching' || (query.state?.data?.content?.some(row => same(row.storeId, storeId)) ?? true);
};
const interaction = (key, kind) => key[0] === 'feed' && key[1] === 'interactions' && key[2] === kind;
const storeRead = key => key[0] === 'stores' && ['list', 'detail', 'my', 'regions'].includes(key[1]) && !key.includes('edit');
const reservationRead = key => key[0] === 'reservations' && ['my', 'manage'].includes(key[1]);
const systemNotificationRead = key => key[0] === 'chat' && (key[1] === 'unread' || key[1] === 'notifications');

export function liveUpdateMatches(query, event) {
    const key = query.queryKey;
    const { domain, entityId: id, parentId, storeId } = event;
    if (domain === 'NEWS') {
        if (event.targetType) return interaction(key, 'status') && key[3] === 'NEWS' && affected(key[4], id)
            || key[0] === 'public-promotions' && (key[1] === 'list' || key[1] === 'detail' && detailAffected(query, key[2], id))
            || key[0] === 'feed' && key[1] === 'posts';
        if (key[0] === 'public-promotions') return key[1] === 'list' || key[1] === 'detail' && detailAffected(query, key[2], id);
        if (key[0] === 'store-news') {
            if (['application', 'detail'].includes(key[1])) return affected(key[2], id);
            return ['applications', 'me'].includes(key[1]) && forStore(key[2], storeId);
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
        || key[0] === 'reviews' && (key[1] === 'mine' ? !id || hasReview(query.state?.data?.content, id) : affected(key[2], storeId || parentId))
        || storeRead(key) && (key[1] !== 'detail' || detailAffected(query, key[2], storeId || parentId));
    if (domain === 'FAVORITE') return key[0] === 'favorites' && (key[1] === 'my' || affected(key[2], storeId || id))
        || key[0] === 'feed' && key[1] === 'posts' && (key[2]?.favoriteOnly || key[2]?.view === 'favorites');
    if (domain === 'RESERVATION') return reservationRead(key) && (key[1] !== 'manage'
        || forStore(key[2] === 'owned' ? key[3] : key[2], storeId));
    return false;
}

/* 재연결은 지원하는 조회만 갱신하며 QR 발급·결제·관리자 감사 경로를 제외한다. */
export function isLiveReadQuery(query) {
    const key = query.queryKey;
    return feedRead(key) || feedOwn(key) || storeRead(key) || reservationRead(key) || systemNotificationRead(key)
        || key[0] === 'waiting-stores' || key[0] === 'waiting'
        || key[0] === 'reviews' || key[0] === 'favorites'
        || key[0] === 'public-promotions' && ['list', 'detail'].includes(key[1])
        || key[0] === 'store-news' && ['applications', 'application', 'me', 'detail', 'stores'].includes(key[1])
        || key[0] === 'feed' && key[1] === 'interactions' && !['config', 'reports', 'report', 'current'].includes(key[2]);
}

export const queryErrorStatus = error => Number(error?.status ?? error?.response?.status);
export const isReadAccessDenied = error => [401, 403, 404, 410].includes(queryErrorStatus(error));

/* 실패한 조회에서 기존 행은 유지하되 빈 캐시를 성공한 빈 결과로 바꾸지 않는다. */
export const isBlockingListReadError = (error, items) => Boolean(error)
    && (isReadAccessDenied(error) || !items?.length);

/* 한 오류 안내의 재시도에서 실패한 조회만 다시 요청한다. 쓰기 작업은 받지 않는다. */
export const refetchFailedReads = queries => Promise.allSettled(
    queries.filter(query => query?.isError).map(query => query.refetch()),
);

export function clearDeniedQueryData(error, query) {
    const status = queryErrorStatus(error);
    const key = query.queryKey;
    const entityRead = key[0] === 'feed' && ['post', 'author'].includes(key[1])
        || key[0] === 'feed' && key[1] === 'interactions' && ['comments', 'replies', 'comment', 'status'].includes(key[2])
        || key[0] === 'reservations' && key[1] === 'qrToken' || key[0] === 'waitingQr'
        || ['public-promotions', 'store-news', 'stores'].includes(key[0]) && ['detail', 'application'].includes(key[1]);
    if ([401, 403].includes(status) || [404, 410].includes(status) && entityRead) {
        // 활성 쿼리를 초기화하면 재시도가 반복될 수 있어 오류 상태를 유지한다.
        query.setState({ data: undefined, dataUpdatedAt: 0 });
    }
}

export const LIVE_UPDATE_DOMAINS = [...DOMAINS];

export function nextNewsBoundary(client, now) {
    let next = Infinity;
    for (const query of client.getQueryCache().findAll({ predicate: value => value.isActive()
        && ['public-promotions', 'store-news'].includes(value.queryKey[0]) })) {
        const data = query.state.data;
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

export const isListQueryLoading = query => query.isPending || query.isPlaceholderData;

const isAuditRead = query => query.queryKey[0] === 'store-news'
    && ['applications', 'application'].includes(query.queryKey[1]);

/* 신호가 끊겨도 기존 확인 주기를 지키며 방금 끝난 조회와 중복하지 않는다. */
export function liveReadInterval(query, { connected = false, domains = [] } = {}) {
    if (!isLiveReadQuery(query) || isAuditRead(query)) return null;
    const key = query.queryKey;
    if (systemNotificationRead(key) && key[1] === 'unread') return null;
    if (key[0] === 'waiting' || key[0] === 'waiting-stores') {
        if (connected && domains.includes('WAITING')) return 60_000;
        return key[0] === 'waiting' && key[2] === 'my' ? 15_000 : 30_000;
    }
    if (connected && domains.includes('STORE') && key[0] === 'stores'
        && ['list', 'regions'].includes(key[1])) return 180_000;
    if (key[0] === 'reservations' && key[1] === 'my'
        && !(connected && domains.includes('RESERVATION'))
        && query.state.data?.content?.some(item => item.status === 'PENDING')) return 10_000;
    if (key[0] === 'feed' && key[1] === 'interactions' && key[2] === 'notifications' && key[3] === 'count'
        && !(connected && domains.includes('NOTIFICATION'))) return 30_000;
    return 60_000;
}

const periodicReady = query => query.isActive() && query.state.fetchStatus === 'idle'
    && !isReadAccessDenied(query.state.error);
const lastReadAt = query => Math.max(query.state.dataUpdatedAt || 0, query.state.errorUpdatedAt || 0);

// 기존 갱신 타이머에서 공개 목록의 첫 통신 실패만 앞당겨요. 성공해야 다시 한 번 허용해요.
const recoveredVersion = new WeakMap();
const canRecoverList = query => {
    const [group, name] = query.queryKey;
    const { error, fetchFailureCount, dataUpdateCount } = query.state;
    if (!error || fetchFailureCount > 1 || error.isStaleSession || error.isServiceAdmissionRequired
        || error.retryAfterSeconds || recoveredVersion.get(query) === (dataUpdateCount ?? 0)) return false;
    if (!(group === 'waiting-stores' || group === 'stores' && name === 'list'
        || group === 'feed' && name === 'posts' || group === 'public-promotions' && name === 'list')) return false;
    const status = queryErrorStatus(error);
    return status ? [500, 502, 503, 504].includes(status)
        : ['unavailable', 'offline'].includes(listRequestErrorKind(error));
};

function readDelay(query, live) {
    const normal = liveReadInterval(query, live);
    if (normal == null) return null;
    if (canRecoverList(query)) return 3_000;
    const wait = Number(query.state.error?.retryAfterSeconds);
    return Number.isFinite(wait) && wait > 0 ? Math.max(normal, wait * 1000) : normal;
}

export function nextLiveRefreshDelay(client, live, now = Date.now()) {
    let delay = Infinity;
    for (const query of client.getQueryCache().findAll()) {
        const interval = readDelay(query, live);
        if (interval != null && periodicReady(query)) delay = Math.min(delay, lastReadAt(query) + interval - now);
    }
    // 긴 Retry-After가 브라우저의 타이머 범위를 넘으면 깨울 때 남은 시간을 다시 계산해요.
    return Number.isFinite(delay) ? Math.min(2_147_483_647, Math.max(250, delay)) : null;
}

function hasPreviousAuthor(query, event) {
    const key = query.queryKey;
    const data = query.state.data;
    if (profileReviews(key)) return hasReview(data?.content, event.entityId) || query.state.fetchStatus === 'fetching';
    if (customerReviewRead(query, event.storeId)) return true;
    if (key[0] !== 'reviews' || key[1] !== 'store' || !same(key[2], event.storeId)) return false;
    if (key[3] === 'comments') return same(key[4], event.entityId);
    const rows = data?.pages?.flatMap(page => page.content) ?? [];
    const review = rows.find(row => same(row.id, event.entityId));
    return review ? !review.mine : query.state.fetchStatus === 'fetching';
}

/* 진행 중인 조회 뒤에 이벤트가 도착하면 완료 뒤 한 번 더 조회한다. */
export function createLiveQueryRefresh(client, current, live = () => ({})) {
    const following = new Map();
    return (events = [], all = false, { periodic = false } = {}) => {
        if (!current()) return;
        const matches = query => {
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
                    following.set(query.queryHash, true);
                    void query.promise.then(refetch, refetch);
                }
            } else refetch();
        }
    };
}
