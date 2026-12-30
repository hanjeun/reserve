import { getImageUrl } from '../../utils/image';

export const MESSENGER_COVER_IMAGE = `/images/messenger-cover-light.png?v=${import.meta.env.VITE_MESSENGER_COVER_REVISION}`;
export const MESSENGER_BRAND_AVATAR = '/icons/RESERVE_logo.png';
const darkRevision = import.meta.env.VITE_MESSENGER_DARK_REVISION;
export const MESSENGER_DARK_COVER_IMAGE = `/images/messenger-cover-dark.png?v=${darkRevision}`;
export const MESSENGER_DARK_BRAND_AVATAR = `/icons/RESERVE_logo_dark.png?v=${darkRevision}`;

// 표시용 사진만 허용한다. 이미지 값으로 탐색/스크립트를 실행하지 않는다.
export function getMessengerImageUrl(value: unknown, fallback: string): string;
export function getMessengerImageUrl(value: unknown, fallback?: string | null): string | null;
export function getMessengerImageUrl(value: unknown, fallback: string | null = null) {
    if (typeof value !== 'string' || !value.trim()) return fallback;
    const source = value.trim();
    if (/^\/(?:icons\/|images\/|og-image\.png(?:\?|$))/.test(source)) return source;
    try {
        const origin = globalThis.location?.origin ?? 'https://reserve.it.kr';
        const url = new URL(source.startsWith('/uploads/') ? getImageUrl(source) : source, origin);
        const apiOrigin = new URL(import.meta.env.VITE_API_BASE_URL || origin, origin).origin;
        if (url.username || url.password) return fallback;
        if (url.protocol === 'https:' || (url.protocol === 'http:' && [origin, apiOrigin].includes(url.origin))) return url.href;
    } catch { /* 잘못된 사진은 브랜드 이미지로 표시한다. */ }
    return fallback;
}
