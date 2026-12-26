import { APP_ORIGIN, LEGACY_ORIGIN, appUrl } from '../config/siteUrls';

export const CHECK_IN_QR_PATH = '/qr/check-in';
const qrToken = (value: unknown) => typeof value === 'string' && /^[\w.-]{1,2048}$/.test(value) ? value : null;

export const checkInQrUrl = (token: string) => appUrl(`${CHECK_IN_QR_PATH}#token=${encodeURIComponent(token)}`);
export const checkInTokenFromHash = (hash: string) => qrToken(new URLSearchParams(hash.slice(1)).get('token'));

export const readCheckInQr = (value: string) => {
    const raw = qrToken(value);
    if (raw) return raw;
    try {
        const { origin, pathname, hash, username, password } = new URL(value);
        if (username || password || pathname !== CHECK_IN_QR_PATH
            || ![window.location.origin, APP_ORIGIN, LEGACY_ORIGIN].includes(origin)) return null;
        return checkInTokenFromHash(hash);
    } catch {
        return null;
    }
};
