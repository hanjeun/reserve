import { OWNER_STORE_SORT_OPTIONS, PUBLIC_STORE_SORT_OPTIONS } from '../constants/api';
import { SERVICE_DOMAIN_OPTIONS } from '../constants/categories';
import { MY_ACTIVITY_TABS } from '../constants/myActivity';
import { REGION_OPTIONS } from '../constants/regions';
import { RESERVATION_SORT_OPTIONS, RESERVATION_STATUS_FILTER_OPTIONS } from '../constants/status';
import { distanceSortParams } from './distanceSort';
import { DEFAULT_PAGE_SIZE } from '../constants/pagination';
import { STORE_LIST_PAGE_SIZE } from '../constants/storeListPageSize';
import { WAITING_STORE_STATUSES, WAITING_STORE_SORTS } from '../components/waiting/waitingDirectoryFilters';
import { STORE_NEWS_TYPES } from './storeNews';
import { feedRegion, FEED_DIRECTORY_VIEWS } from './feed';
import { normalizePublicId } from './publicAddress';
import { spaceSortOptions } from '../components/store/spaceColumns';
import { VIEW_MODES } from './viewMode';
import { isPositiveQueryNumber, lastQueryPage, readQuerySelection, writeQuerySelection } from './querySelection';

const valuesOf = options => new Set(options.map(option => option.value));
const domains = valuesOf(SERVICE_DOMAIN_OPTIONS);
const ownerSorts = valuesOf(OWNER_STORE_SORT_OPTIONS);
const publicSorts = valuesOf(PUBLIC_STORE_SORT_OPTIONS);
const reservationSorts = valuesOf(RESERVATION_SORT_OPTIONS);
const reservationStatuses = valuesOf(RESERVATION_STATUS_FILTER_OPTIONS);
const regions = new Set([
    ...REGION_OPTIONS.flatMap(({ value, label }) => label.endsWith('시')
        ? [value, label, `${value}시`] : [value, label]),
    '강원도', '전라북도', '제주도',
]);
const isRegion = value => {
    if (value === 'all') return true;
    const parts = value.trim().split(/\s+/);
    return value.length <= 100 && parts.length <= 2 && regions.has(parts[0]);
};
export const isSpaceDate = value => {
    if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(value + 'T00:00:00Z');
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
};
const isFeedPage = value => isPositiveQueryNumber(value, 10_000);
const isWaitingPage = value => isPositiveQueryNumber(value, 100_000);
const schemas = {
    '/my-stores': { tab: new Set(['spaces', 'reservations']), date: isSpaceDate,
        view: VIEW_MODES, slotSort: valuesOf(spaceSortOptions), sort: ownerSorts, domain: domains },
    '/my-favorites': { kind: new Set(['all', 'stores', 'posts', 'news', 'comments', 'people']), view: VIEW_MODES },
    '/my-activity': { tab: valuesOf(MY_ACTIVITY_TABS), page: isFeedPage,
        view: VIEW_MODES, kind: new Set(['all', 'stores', 'posts', 'news', 'comments', 'people']) },
    '/my-reservations': { tab: new Set(['reservation', 'waiting']), view: VIEW_MODES, status: reservationStatuses, sort: reservationSorts,
        page: value => isPositiveQueryNumber(value, lastQueryPage(DEFAULT_PAGE_SIZE)),
        waitingStatus: new Set(['ALL', 'WAITING', 'CALLED', 'SEATED', 'CANCELLED']),
        waitingSort: new Set(['recent', 'oldest']), waitingPage: isWaitingPage,
        notification: isPositiveQueryNumber },
    '/stores': { view: VIEW_MODES, keyword: null, region: isRegion, domain: domains, sort: publicSorts,
        lat: null, lng: null, page: value => isPositiveQueryNumber(value, lastQueryPage(STORE_LIST_PAGE_SIZE)) },
    '/waiting': { view: VIEW_MODES, keyword: value => value.length <= 100, region: isRegion, status: valuesOf(WAITING_STORE_STATUSES),
        sort: valuesOf(WAITING_STORE_SORTS), page: isWaitingPage },
    '/benefits': { newsType: new Set(['ALL', ...STORE_NEWS_TYPES.map(option => option.value)]),
        period: new Set(['ONGOING', 'ALL']), keyword: value => value.length <= 100,
        page: isFeedPage },
    // 이전 링크의 임시보관함 선택을 피드 진입점까지 보존한다.
    '/feed': { view: valuesOf(FEED_DIRECTORY_VIEWS).add('drafts'), region: value => value === 'all' || feedRegion(value) !== null,
        page: isFeedPage },
    '/profile/:publicId': { tab: new Set(['posts', 'comments', 'stores', 'reviews', 'favorites']),
        view: VIEW_MODES, store: value => normalizePublicId(value) !== null,
        kind: new Set(['all', 'stores', 'posts', 'news', 'comments', 'people']),
        page: isFeedPage },
    '/feed/notifications': { view: new Set(['all', 'unread']), page: isFeedPage },
};
const defaults = {
    '/my-stores': { view: 'cards', sort: 'recent', domain: '' },
    '/my-favorites': { view: 'cards', kind: 'all' },
    '/my-reservations': { view: 'list', tab: 'reservation' },
    '/stores': { view: 'cards', sort: 'recommended', domain: '', page: '1' },
    '/waiting': { view: 'cards', status: 'ALL', sort: 'recommended', page: '1' },
    '/benefits': { newsType: 'ALL', period: 'ONGOING', page: '1' },
    '/feed': { view: 'all', page: '1' },
    '/profile/:publicId': { page: '1' },
    '/feed/notifications': { view: 'all', page: '1' },
};
const isAttribution = key => /^(utm_(source|medium|campaign|term|content|id)|gclid|fbclid)$/.test(key);
// 검색 상세와 알림 상세가 동시에 열리지 않도록 한 진입점만 허용해요.
export function reservationNotificationId(params) {
    const ids = params.getAll('notification');
    if (params.get('tab') === 'waiting' || params.has('reservationId') || params.has('entryId')) return null;
    return ids.length === 1 && isPositiveQueryNumber(ids[0]) ? Number(ids[0]) : null;
}

const normalizedListPath = pathname => pathname.replace(/\/+$/, '').toLowerCase();
const listSchemaPath = path => path === '/profile' || /^\/(?:profile|feed\/u)\/[^/]+$/.test(path)
    ? '/profile/:publicId' : path;

// 진입 순서에 관계없이 목록 조건은 스키마 순서로, 유입 정보는 원래 순서로 유지해요.
export function orderListQueryParams(pathname, params) {
    const schema = schemas[listSchemaPath(normalizedListPath(pathname))];
    if (!schema) return params;
    const ordered = new URLSearchParams();
    for (const key of Object.keys(schema)) {
        for (const value of params.getAll(key)) ordered.append(key, value);
    }
    for (const [key, value] of params) {
        if (!Object.hasOwn(schema, key)) ordered.append(key, value);
    }
    return ordered;
}

/* 잘못된 목록 옵션은 정상 페이지를 오류로 바꾸지 않고 정규화한다. */
export function normalizeListQueryParams(pathname, searchParams) {
    const next = new URLSearchParams(searchParams);
    const normalizedPath = normalizedListPath(pathname);
    const path = listSchemaPath(normalizedPath);
    const schema = schemas[path];
    if (!schema) return next;
    const defaultValues = { ...defaults[path] };
    if (normalizedPath === '/profile') delete defaultValues.page;
    if (path === '/my-activity' && next.get('tab') === 'favorites') {
        next.delete('page');
        defaultValues.kind = 'all';
    }
    if (path === '/profile/:publicId' && next.get('tab') === 'favorites') {
        next.delete('page');
        delete defaultValues.page;
        defaultValues.kind = 'all';
    } else if (path === '/profile/:publicId') next.delete('kind');
    if (path === '/my-reservations') {
        if (reservationNotificationId(next) == null) next.delete('notification');
        Object.assign(defaultValues, next.get('tab') === 'waiting'
            ? { waitingStatus: 'ALL', waitingSort: 'recent', waitingPage: '1' }
            : { status: 'ALL', sort: 'recent' });
    }
    if (path === '/feed' && !['mine', 'drafts'].includes(next.get('view'))) defaultValues.region = 'all';
    for (const key of new Set(next.keys())) {
        if (!isAttribution(key) && !Object.hasOwn(schema, key)) next.delete(key);
    }
    // 주소에 들어온 이름으로 함수를 찾지 않고 화면에 등록한 규칙만 실행한다.
    for (const [key, rule] of Object.entries(schema)) {
        if (!next.has(key)) continue;
        let value = readQuerySelection(key, next.get(key));
        if (key === 'keyword') value = value.trim();
        if (key === 'region' && value === '' && ['/stores', '/waiting', '/feed'].includes(path)) {
            value = 'all';
            next.set(key, value);
        }
        // 빈 전체 선택은 region=all로 정규화해 저장된 지역과 구분한다.
        const emptySelection = value === '' && (defaultValues[key] === ''
            || key === 'region' && (path === '/stores' || path === '/waiting'));
        const valid = emptySelection || (value !== ''
            && (rule == null || (rule instanceof Set ? rule.has(value) : rule(value))));
        if (!valid) next.delete(key);
        else next.set(key, writeQuerySelection(key, value)); // 지원하는 옵션마다 값 하나만 유지한다.
    }
    if (path === '/stores') {
        const distance = next.get('sort') === 'distance';
        const location = distance && distanceSortParams({ latitude: next.get('lat'), longitude: next.get('lng') });
        if (location) {
            next.set('lat', location.lat);
            next.set('lng', location.lng);
        } else {
            // 좌표가 없는 거리순 링크는 서버가 실제로 적용하는 별점순과 맞춰요.
            if (distance) next.set('sort', 'rating');
            next.delete('lat');
            next.delete('lng');
        }
    }
    for (const [key, value] of Object.entries(defaultValues)) {
        if (!next.has(key)) next.set(key, writeQuerySelection(key, value));
    }
    return orderListQueryParams(path, next);
}
