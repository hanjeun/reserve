import { OWNER_STORE_SORT_OPTIONS, PUBLIC_STORE_SORT_OPTIONS } from '../constants/api';
import { SERVICE_DOMAIN_OPTIONS } from '../constants/categories';
import { MY_ACTIVITY_TABS } from '../constants/myActivity';
import { REGION_OPTIONS } from '../constants/regions';
import { RESERVATION_SORT_OPTIONS, RESERVATION_STATUS_FILTER_OPTIONS } from '../constants/status';
import { hasDistanceCoordinates } from './distanceSort';
import { WAITING_STORE_STATUSES, WAITING_STORE_SORTS } from '../components/waiting/waitingDirectoryFilters';
import { STORE_NEWS_TYPES } from './storeNews';
import { feedRegion, FEED_DIRECTORY_VIEWS } from './feed';
import { normalizePublicId } from './publicAddress';
import { spaceSortOptions } from '../components/store/spaceColumns';
import { VIEW_MODES } from './viewMode';
import { readQuerySelection, writeQuerySelection } from './querySelection';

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
    return parts.length <= 2 && regions.has(parts[0]);
};
export const isSpaceDate = value => {
    if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(value + 'T00:00:00Z');
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
};
const isPage = value => /^[1-9]\d*$/.test(value)
    && Number.isSafeInteger(Number(value)) && Number(value) <= 2147483647;
const schemas = {
    '/my-stores': { view: VIEW_MODES, domain: domains, sort: ownerSorts,
        tab: new Set(['spaces', 'reservations']), date: isSpaceDate, slotSort: valuesOf(spaceSortOptions) },
    '/my-favorites': { view: VIEW_MODES, kind: new Set(['all', 'stores', 'posts', 'news', 'comments', 'people']) },
    '/my-activity': { tab: valuesOf(MY_ACTIVITY_TABS), page: value => isPage(value) && Number(value) <= 10000,
        view: VIEW_MODES, kind: new Set(['all', 'stores', 'posts', 'news', 'comments', 'people']) },
    '/my-reservations': { view: VIEW_MODES, status: reservationStatuses, sort: reservationSorts, page: isPage,
        tab: new Set(['reservation', 'waiting']), waitingPage: value => isPage(value) && Number(value) <= 100_000,
        waitingStatus: new Set(['ALL', 'WAITING', 'CALLED', 'SEATED', 'CANCELLED']),
        waitingSort: new Set(['recent', 'oldest']), waitingKeyword: value => value.length <= 100 },
    '/stores': { view: VIEW_MODES, keyword: null, domain: domains, sort: publicSorts,
        region: isRegion, page: isPage, lat: null, lng: null },
    '/waiting': { view: VIEW_MODES, keyword: null, status: valuesOf(WAITING_STORE_STATUSES),
        sort: valuesOf(WAITING_STORE_SORTS), region: isRegion,
        page: value => isPage(value) && Number(value) <= 100_000 },
    '/benefits': { newsType: new Set(['ALL', ...STORE_NEWS_TYPES.map(option => option.value)]),
        period: new Set(['ONGOING', 'ALL']), page: value => isPage(value) && Number(value) <= 10_000 },
    '/feed': { view: valuesOf(FEED_DIRECTORY_VIEWS), region: value => value === 'all' || feedRegion(value) !== null,
        page: value => isPage(value) && Number(value) <= 10_000 },
    '/profile/:publicId': { tab: new Set(['posts', 'comments', 'stores', 'reviews', 'favorites']),
        view: VIEW_MODES, store: value => normalizePublicId(value) !== null,
        kind: new Set(['all', 'stores', 'posts', 'news', 'comments', 'people']),
        page: value => isPage(value) && Number(value) <= 10_000 },
    '/feed/notifications': { view: new Set(['all', 'unread']), page: value => isPage(value) && Number(value) <= 10_000 },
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

/* 잘못된 목록 옵션은 정상 페이지를 오류로 바꾸지 않고 정규화한다. */
export function normalizeListQueryParams(pathname, searchParams) {
    const next = new URLSearchParams(searchParams);
    const normalizedPath = pathname.replace(/\/+$/, '').toLowerCase();
    const path = normalizedPath === '/profile' || /^\/(?:profile|feed\/u)\/[^/]+$/.test(normalizedPath) ? '/profile/:publicId' : normalizedPath;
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
        Object.assign(defaultValues, next.get('tab') === 'waiting'
            ? { waitingStatus: 'ALL', waitingSort: 'recent', waitingPage: '1' }
            : { status: 'ALL', sort: 'recent' });
    }
    if (path === '/feed' && !['mine', 'drafts'].includes(next.get('view'))) defaultValues.region = 'all';
    for (const key of new Set(next.keys())) {
        if (isAttribution(key)) continue;
        let value = readQuerySelection(key, next.get(key));
        if (key === 'region' && value === '' && ['/stores', '/waiting', '/feed'].includes(path)) {
            value = 'all';
            next.set(key, value);
        }
        const rule = schema[key];
        // 빈 전체 선택은 region=all로 정규화해 저장된 지역과 구분한다.
        const emptySelection = value === '' && (defaultValues[key] === ''
            || key === 'region' && (path === '/stores' || path === '/waiting'));
        const valid = Object.hasOwn(schema, key) && (emptySelection || value !== ''
            && (rule == null || (rule instanceof Set ? rule.has(value) : rule(value))));
        if (!valid) next.delete(key);
        else next.set(key, writeQuerySelection(key, value)); // 지원하는 옵션마다 값 하나만 유지한다.
    }
    if (Object.hasOwn(schema, 'lat') && !hasDistanceCoordinates(next.get('lat'), next.get('lng'))) {
        next.delete('lat');
        next.delete('lng');
    }
    for (const [key, value] of Object.entries(defaultValues)) {
        if (!next.has(key)) next.set(key, writeQuerySelection(key, value));
    }
    return next;
}
