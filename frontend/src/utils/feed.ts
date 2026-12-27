import { versionedApiUrl } from '../api/apiVersion';
import type { Profile } from '../services/feedService';
import { REGION_OPTIONS } from '../constants/regions';
import { normalizePublicId, publicPath } from './publicAddress';
import { readQueryPage } from './querySelection';

type FeedTotals = { page?: { totalElements: number }; totalElements?: number };

export const FEED_PAGE_SIZE = 12;
export const PROFILE_TAB_LABELS = { posts: '게시물', comments: '댓글', stores: '가게', reviews: '리뷰', favorites: '찜' };
export function profileTabs(profile: Profile | null | undefined,
    { own, owner, publicId = profile?.publicId, enabled }: { own: boolean; owner: boolean; publicId?: string; enabled?: boolean }) {
    const candidates: Array<keyof NonNullable<Profile['activityAccess']>> = enabled || (own && enabled == null)
        ? ['posts', 'comments', 'stores', 'reviews'] : ['stores', 'reviews'];
    const access = profile?.activityAccess;
    const visible = access ? candidates.filter(key => access[key] === true) : enabled || profile?.activityAvailable === true ? candidates : [];
    if (!owner) return visible;
    const available = authorPath(publicId) ? visible : [];
    return ['posts', ...(available.includes('comments') ? ['comments'] : []), ...(available.includes('stores') ? ['stores'] : []), 'reviews', 'favorites'];
}
export const FEED_DIRECTORY_VIEWS = [
    { value: 'all', label: '최신순' }, { value: 'popular', label: '인기순' },
    { value: 'favorites', label: '관심 가게' }, { value: 'mine', label: '내 게시물' },
];
export const FEED_CONTENT_LIMIT = 2000;
export const FEED_REPORT_REASONS = [
    { value: 'SPAM', label: '광고·스팸' }, { value: 'ABUSE', label: '욕설·괴롭힘' },
    { value: 'PRIVACY', label: '개인정보·권리 침해' }, { value: 'OTHER', label: '그 밖의 문제' },
];
export const feedRegion = (value: unknown) => {
    if (typeof value !== 'string') return null;
    const normalized = value.trim().replace(/\s+/g, ' ');
    const [province, district, ...rest] = normalized.split(' ');
    return normalized.length <= 50 && !rest.length && REGION_OPTIONS.some(item => item.value === province)
        && (!district || /^[가-힣A-Za-z0-9·-]+$/.test(district)) ? normalized : null;
};
export const feedPage = (value?: string | null) => readQueryPage(value, 10_000);
export const feedTotal = (result?: FeedTotals | null) => {
    const total = result?.page?.totalElements ?? result?.totalElements ?? 0;
    return Number.isSafeInteger(total) && total >= 0 ? total : 0;
};
export const feedDate = (value: string | null | undefined, { dateOnly = false } = {}) => {
    if (!value) return '';
    // 서버의 LocalDateTime은 운영 저장 관례인 UTC이며 오프셋 없는 값에만 Z를 붙인다.
    const date = new Date(/(?:Z|[+-]\d\d:\d\d)$/.test(value) ? value : `${value}Z`);
    return Number.isNaN(date.getTime()) ? '' : new Intl.DateTimeFormat('ko-KR', {
        timeZone: 'Asia/Seoul', dateStyle: 'medium', timeStyle: dateOnly ? undefined : 'short',
    }).format(date);
};
export const feedRelativeDate = (value?: string | null) => {
    if (!value) return '';
    const date = new Date(/(?:Z|[+-]\d\d:\d\d)$/.test(value) ? value : `${value}Z`);
    if (Number.isNaN(date.getTime())) return '';
    const seconds = Math.max(0, (Date.now() - date.getTime()) / 1000);
    if (seconds < 60) return '방금';
    if (seconds < 3600) return `${Math.floor(seconds / 60)}분`;
    if (seconds < 86400) return `${Math.floor(seconds / 3600)}시간`;
    if (seconds < 604800) return `${Math.floor(seconds / 86400)}일`;
    return new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', dateStyle: 'short' }).format(date);
};
export const feedMediaUrl = (value: string | null | undefined, size?: 'thumbnail') => {
    if (!value) return undefined;
    if (value.startsWith('blob:')) return value;
    if (!/^\/api\/(?:v1\/)?(?:feed\/media\/\d+|store-news\/media\/\d+|admin\/feed\/(?:reports|comment-reports|comments)\/\d+\/images\/\d+|admin\/promotions\/\d+\/images\/\d+)$/.test(value)) return undefined;
    const url = versionedApiUrl(value);
    const thumbnail = size === 'thumbnail' && /^\/api\/(?:v1\/)?(?:feed|store-news)\/media\/\d+$/.test(value);
    return `${import.meta.env.VITE_API_BASE_URL || ''}${url}${thumbnail ? '?size=thumbnail' : ''}`;
};
export function feedGalleryImages<T extends { url?: string | null }>(images: readonly T[] = []) {
    return images.map(image => {
        const original = feedMediaUrl(image.url);
        const src = feedMediaUrl(image.url, 'thumbnail');
        return { ...image, src, previewSrc: src === original ? undefined : original };
    }).filter(image => image.src);
}
export const postPath = (publicId: unknown) => publicPath('/feed/posts/', publicId);

export function postCommentsPath(postPublicId: unknown, commentPublicId?: unknown) {
    const path = postPath(postPublicId);
    const comment = normalizePublicId(commentPublicId);
    return path ? path + (comment ? '#comment-' + comment : '#comments') : null;
}
export const authorPath = (id: unknown) => typeof id === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)
    ? '/profile/' + id.toLowerCase() : null;
export const normalizeProfileSettingsTab = (key: string) => key === 'photo' || key === 'public-profile' ? 'profile' : key;
export const feedStateLabel = (state: string) => ({ DRAFT: '임시저장', HIDDEN: '관리자 숨김', DELETED: '삭제됨' } as Partial<Record<string, string>>)[state];
