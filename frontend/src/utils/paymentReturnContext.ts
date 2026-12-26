import { STORE_DETAIL_PATH, storeDetailPath } from './storePublicAddress';

type ReturnLocation = { pathname: string; search?: string; hash?: string };
type HistoryEntry = { key: string; pathname: string };
type PaymentReturn = { merchantUid: string; memberId: number; path: string; at: number };
type PaymentKind = 'RESERVATION' | 'ADVERTISEMENT';
type TermsReturn = HistoryEntry & { memberId: number; epoch: number; kind: PaymentKind; at: number };

const KEY = 'reserve:payment-return';
const MAX_AGE = 30 * 60 * 1000;
const MAX_ENTRIES = 5;
let entries: PaymentReturn[] = [];
let termsReturn: TermsReturn | null = null;

function returnPath(location: ReturnLocation) {
    if (STORE_DETAIL_PATH.test(location?.pathname)) return location.pathname.toLowerCase().replace(/\/$/, '');
    if (location?.pathname !== '/my-reservations') return null;
    const params = new URLSearchParams(location.search);
    const saved = new URLSearchParams();
    for (const key of ['status', 'sort', 'page', 'view']) {
        const value = params.get(key);
        if (value && /^[A-Za-z0-9_-]{1,32}$/.test(value)) saved.set(key, value);
    }
    return '/my-reservations' + (saved.size ? '?' + saved : '');
}

function read() {
    try {
        const saved: PaymentReturn[] | null = JSON.parse(sessionStorage.getItem(KEY) || 'null');
        if (Array.isArray(saved)) entries = saved;
    } catch { /* 저장소를 사용할 수 없으면 현재 탭의 이동 정보만 사용해요. */ }
    const now = Date.now();
    entries = entries.filter(entry => entry && Number.isFinite(entry.at)
        && entry.at <= now && now - entry.at < MAX_AGE).slice(-MAX_ENTRIES);
    return entries;
}

function save() {
    try {
        if (entries.length) sessionStorage.setItem(KEY, JSON.stringify(entries));
        else sessionStorage.removeItem(KEY);
    } catch { /* 이동 정보의 저장 실패가 결제 상태를 바꾸지 않아요. */ }
}

// 복귀 위치만 보관해요. 결제 성공·실패와 주문 소유권은 서버에서 확인해요.
export function rememberPaymentReturn(merchantUid: string, memberId: number, location: ReturnLocation) {
    const path = returnPath(location);
    if (!path || !Number.isSafeInteger(memberId) || memberId <= 0
        || typeof merchantUid !== 'string' || !merchantUid || merchantUid.length > 255) return;
    entries = read().filter(entry => entry.merchantUid !== merchantUid);
    entries.push({ merchantUid, memberId, path, at: Date.now() });
    entries = entries.slice(-MAX_ENTRIES);
    save();
}

export function consumePaymentReturn(merchantUid: string, memberId: number, storePublicId?: string | null) {
    const entry = read().find(item => item.merchantUid === merchantUid && item.memberId === memberId);
    entries = entries.filter(item => item.merchantUid !== merchantUid);
    save();
    if (typeof entry?.path !== 'string') return '/my-reservations';
    const [pathname, search = ''] = entry.path.split('?');
    const path = returnPath({ pathname, search });
    return path && (pathname === '/my-reservations' || path === storeDetailPath({ publicId: storePublicId })) ? path : '/my-reservations';
}

export function clearPaymentReturns() {
    entries = [];
    termsReturn = null;
    save();
}

// 약관을 읽은 같은 방문 기록에만 안내를 복원하며 결제 정보·동의 상태는 저장하지 않아요.
export function rememberPaymentTermsReturn(location: HistoryEntry, memberId: number | null | undefined, epoch: number, kind: PaymentKind) {
    if (!(Number.isSafeInteger as (value: unknown) => value is number)(memberId) || memberId <= 0 || !location?.key
        || !location.pathname?.startsWith('/') || location.pathname.startsWith('//')
        || !['RESERVATION', 'ADVERTISEMENT'].includes(kind)) return;
    termsReturn = { key: location.key, pathname: location.pathname, memberId, epoch, kind, at: Date.now() };
}

export function consumePaymentTermsReturn(location: HistoryEntry, memberId: number | null | undefined, epoch: number, navigationType: string) {
    const notice = termsReturn;
    if (!notice) return null;
    if (notice.memberId !== memberId || notice.epoch !== epoch || Date.now() < notice.at || Date.now() - notice.at >= MAX_AGE) {
        termsReturn = null;
        return null;
    }
    if (navigationType !== 'POP' || notice.key !== location.key || notice.pathname !== location.pathname) return null;
    termsReturn = null;
    return notice;
}
