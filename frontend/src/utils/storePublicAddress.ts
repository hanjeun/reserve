import { normalizePublicId, publicPath, UUID_V4 } from './publicAddress';

export const STORE_DETAIL_PATH = new RegExp('^/store/(' + UUID_V4 + ')/?$');
export const normalizeStorePublicId = normalizePublicId;

export function currentAiStorePublicId(pathname: unknown) {
    const match = typeof pathname === 'string' && STORE_DETAIL_PATH.exec(pathname);
    return match ? normalizeStorePublicId(match[1]) : undefined;
}

export const isLegacyStoreId = (value: unknown) => /^\d+$/.test(String(value ?? ''))
    && Number.isSafeInteger(Number(value)) && Number(value) > 0;

export const storeDetailPath = (store?: { publicId?: unknown } | null) => publicPath('/store/', store?.publicId);
