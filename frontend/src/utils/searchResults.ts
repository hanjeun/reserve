import { SEARCH_GROUP_LIMIT } from '../constants/searchCatalog';
import { storeDetailPath } from './storePublicAddress';
import { publicStoreImageUrl } from './storeImages';
import { benefitPath, publicPath } from './publicAddress';

export const positiveSearchId = (value: unknown) => typeof value === 'string' && /^[1-9]\d*$/.test(value)
    && Number.isSafeInteger(Number(value)) ? Number(value) : null;
const types = { stores: 'STORE', benefits: 'BENEFIT', feed: 'FEED', reservations: 'RESERVATION', waiting: 'WAITING', messages: 'MESSAGE' } as const;
type SearchGroup = keyof typeof types;
type Destination = { id: number; type: typeof types[SearchGroup]; path: string };
type SourceItem = Destination & Record<string, unknown> & { title: string; description?: string | null };
export type SearchItem = Destination & {
    title: string; description: string; thumbnailUrl?: string; verifiedBusiness?: boolean; squareListImage?: boolean;
};
export type SearchPage = { keyword: string; groups: {
    key: SearchGroup; title: string; items: SearchItem[]; hasMore: boolean; error: { status: number; message?: string } | null;
}[] };
const titles: Record<SearchGroup, string> = {
    stores: '가게', benefits: '혜택', feed: '피드', reservations: '내 예약', waiting: '내 웨이팅', messages: '메시지',
};
const record = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === 'object' && !Array.isArray(value));
const ownerRole = (role?: string) => role === 'BUSINESS' || role === 'ADMIN';

export function isSearchResultPath(key: SearchGroup, item: unknown, role?: string): item is Destination & Record<string, unknown> {
    if (!record(item) || typeof item.id !== 'number' || !Number.isSafeInteger(item.id) || item.id <= 0
        || typeof item.path !== 'string' || item.type !== types[key]) return false;
    if (key === 'stores') return item.path === storeDetailPath(item);
    if (key === 'benefits') return item.path === benefitPath(item.publicId);
    if (key === 'feed') return item.path === publicPath('/feed/posts/', item.publicId);
    if (key === 'reservations') return item.path === `/my-reservations?reservationId=${item.id}`;
    if (key === 'waiting') return item.path === `/my-reservations?tab=waiting&entryId=${item.id}`;
    if (key !== 'messages') return false;
    if (item.path === '/messages?kind=support') return true;
    const match = /^\/messages\?(storeId|ownerRoomId)=([1-9]\d*)$/.exec(item.path);
    return Boolean(match && positiveSearchId(match[2]) && (match[1] !== 'ownerRoomId' || ownerRole(role)));
}

/* 알 수 없는 경로·식별자 불일치·잘못된 응답을 이동 대상으로 사용하지 않는다. */
export function normalizeSearchResponse(response: unknown, keyword: string, keys: SearchGroup[], role?: string): SearchPage {
    if (!record(response) || response.keyword !== keyword || !Array.isArray(response.groups)) {
        throw Object.assign(new Error('검색 응답 형식을 확인할 수 없어요.'), { isInvalidSearchResponse: true });
    }
    const groups: unknown[] = response.groups;
    return { keyword, groups: keys.map(key => {
        const matches = groups.filter((group): group is Record<string, unknown> => record(group) && group.key === key);
        const group = matches.length === 1 ? matches[0] : null;
        if (!group || !Array.isArray(group.items) || group.items.length > SEARCH_GROUP_LIMIT
            || typeof group.hasMore !== 'boolean' || group.error != null && (!record(group.error) || group.error.status !== 503)
            || !group.items.every((item: unknown): item is SourceItem => isSearchResultPath(key, item, role)
                && typeof item.title === 'string' && item.title.trim().length > 0 && item.title.length <= 300
                && (item.description == null || typeof item.description === 'string'))) {
            return { key, title: titles[key], items: [], hasMore: false,
                error: { status: 503, message: '검색 결과를 확인할 수 없어요. 다시 시도해주세요.' } };
        }
        return { key, title: titles[key], hasMore: group.hasMore, error: group.error ? { status: 503 } : null,
            items: group.items.map(item => {
                const thumbnailUrl = key === 'stores' ? publicStoreImageUrl(item.thumbnailUrl, item.id, { thumbnailOnly: true, publicId: item.publicId }) : null;
                const verifiedBusiness = key === 'stores' && item.verifiedBusiness === true;
                const squareListImage = key === 'stores' && item.squareListImage === true;
                return { id: item.id, type: item.type, title: item.title, description: item.description?.slice(0, 200) ?? '',
                    path: item.path, ...(thumbnailUrl && { thumbnailUrl }), ...(verifiedBusiness && { verifiedBusiness }),
                    ...(squareListImage && { squareListImage }) };
            }) };
    }) };
}

type MessageTarget = { kind: 'store'; storeId: number } | { kind: 'owner'; roomId: number } | { kind: 'support' };
export function parseSearchMessageTarget(params: URLSearchParams, role?: string): MessageTarget | null {
    if (params.getAll('storeId').length > 1 || params.getAll('ownerRoomId').length > 1 || params.getAll('kind').length > 1) return null;
    const present = ['storeId', 'ownerRoomId', 'kind'].filter(key => params.has(key));
    if (present.length !== 1) return null;
    const storeId = positiveSearchId(params.get('storeId'));
    if (storeId) return { kind: 'store', storeId };
    const roomId = positiveSearchId(params.get('ownerRoomId'));
    if (roomId && ownerRole(role)) return { kind: 'owner', roomId };
    return params.get('kind') === 'support' ? { kind: 'support' } : null;
}
