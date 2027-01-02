import { imageDimensions, storePhotoSize } from './imageDimensions';
import { isLegacyStoreId, normalizeStorePublicId } from './storePublicAddress';

const IMAGE_HOSTS = new Set(['cdn.reserve.it.kr', 'reserve.it.kr', 'app.reserve.it.kr']);
const STORE_COVER_KEY = /^\/(?:local\/)?users\/[0-9]+\/stores\/(?:[0-9]+|[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\/thumbnails\/[0-9a-f-]{36}\.cover-v([12])\.(?:jpg|png)$/;
const STORE_COVER_SIDES = { compact: 512, card: 768 };
type CoverSize = keyof typeof STORE_COVER_SIDES;
type CoverMap = Record<string, Partial<Record<CoverSize | 'original', string>>>;
type Gallery = {
    mainImageUrl?: string | null;
    mainImageWidth?: number | null;
    mainImageHeight?: number | null;
    detailImageUrls?: string[] | null;
    detailImageMeta?: Array<{ url: string; width?: number | null; height?: number | null }> | null;
} | null | undefined;
const legacyCovers: CoverMap | undefined = import.meta.env.DEV ? import.meta.env.VITE_RESERVE_LEGACY_COVERS : undefined;
const useOriginalPreview = legacyCovers
    && new URLSearchParams(globalThis.location?.search).get('coverPreview') === 'original';

export function storeCoverUrl(value: string, size: CoverSize): string;
export function storeCoverUrl(value: string | null, size: CoverSize): string | null;
export function storeCoverUrl(value: string | undefined, size: CoverSize): string | undefined;
export function storeCoverUrl(value: string | null | undefined, size: CoverSize): string | null | undefined;
export function storeCoverUrl(value: string | null | undefined, size: CoverSize) {
    const side = STORE_COVER_SIDES[size];
    if (typeof value !== 'string' || !Number.isInteger(side)) return value;
    if (import.meta.env.DEV) {
        const preview = legacyCovers?.[value];
        if (preview) {
            const path = useOriginalPreview ? preview.original : preview[size];
            if (path) return new URL(path, window.location.origin).href;
        }
    }
    try {
        const url = new URL(value);
        if (url.protocol === 'https:' && IMAGE_HOSTS.has(url.hostname) && !url.username && !url.password && !url.port
            && !url.search && !url.hash) {
            const marker = STORE_COVER_KEY.exec(url.pathname);
            if (marker && (size === 'card' || marker[1] === '2')) return url.href + '.' + side;
        }
    } catch { /* 축소본 표기가 없는 경로는 기존 출처로 표시한다. */ }
    return value;
}

export function publicStoreImageUrl(value: unknown, storeId: unknown,
    { thumbnailOnly = false, publicId = null }: { thumbnailOnly?: boolean; publicId?: unknown } = {}) {
    if (typeof value !== 'string' || !isLegacyStoreId(storeId)) return null;
    try {
        const url = new URL(value);
        const path = decodeURIComponent(url.pathname);
        const uuid = normalizeStorePublicId(publicId);
        const storePath = uuid ? `(?:${storeId}|${uuid})` : String(storeId);
        const folder = thumbnailOnly ? 'thumbnails' : '(?:images|thumbnails)';
        const namespace = thumbnailOnly ? '(?:/local)?' : '';
        if (url.protocol !== 'https:' || !IMAGE_HOSTS.has(url.hostname) || url.username || url.password
            || url.port || url.search || url.hash || path.includes('\\')
            || !new RegExp(`^${namespace}/users/[0-9]+/stores/${storePath}/${folder}/[^/]+$`).test(path)) return null;
        return value;
    } catch { return null; }
}

/* 상세·골격·캐시 힌트가 같은 사진 순서를 사용한다. */
export const storeGalleryImages = (store: Gallery) => {
    if (!store) return [];
    if (store.detailImageUrls?.length) {
        return store.detailImageUrls.map(url => {
            const meta = store.detailImageMeta?.find(image => image?.url === url);
            // 상세 크기가 없는 사진도 대표 사진과 주소가 같으면 로딩 전부터 원래 높이를 확보해요.
            const size = imageDimensions(meta) ?? (url === store.mainImageUrl ? storePhotoSize(store) : null);
            return { url, ...size };
        });
    }
    return [{ url: store.mainImageUrl, ...imageDimensions({ width: store.mainImageWidth, height: store.mainImageHeight }) }];
};

export const storeCoverImage = (store: Gallery) => storeGalleryImages(store)[0] ?? null;

/* 높이 자동 조정이 없는 캐러셀은 같은 너비의 사진 중 최대 높이를 사용한다. */
export const storeGalleryLayoutRatio = (store: Gallery) => {
    const images = storeGalleryImages(store);
    if (images.length < 2) return null;
    let ratio = Infinity;
    for (const image of images) {
        const size = imageDimensions(image);
        if (!image.url || !size) return null;
        ratio = Math.min(ratio, size.width / size.height);
    }
    return ratio;
};
