const key = 'reserve_email_verify';
type PendingEmail = { email: string; endTime: number };
let expiry: ReturnType<typeof setTimeout> | undefined;

function parse(raw: string): PendingEmail | null {
    try {
        const value: unknown = JSON.parse(raw);
        if (!value || typeof value !== 'object' || !('email' in value) || !('endTime' in value)) return null;
        const { email, endTime } = value;
        if (typeof email !== 'string' || !email || typeof endTime !== 'number' || !Number.isSafeInteger(endTime)) return null;
        return { endTime, email };
    } catch { return null; }
}

export function readPendingEmail(): PendingEmail | null {
    try {
        const raw = localStorage.getItem(key);
        return raw ? parse(raw) : null;
    } catch { return null; }
}

// 화면을 떠나도 만료 시 삭제해요. 탭을 모두 닫았으면 다음 앱 시작 때 정리해요.
export function expirePendingEmail() {
    clearTimeout(expiry);
    try {
        const raw = localStorage.getItem(key);
        if (raw == null) return;
        const value = parse(raw);
        const delay = value ? value.endTime - Date.now() : 0;
        if (!value || delay <= 0) {
            if (localStorage.getItem(key) === raw) localStorage.removeItem(key);
            return;
        }
        expiry = setTimeout(expirePendingEmail, Math.min(delay, 2_147_483_647));
        const minimal = JSON.stringify(value);
        if (raw !== minimal && localStorage.getItem(key) === raw) localStorage.setItem(key, minimal);
    } catch { /* 브라우저 저장이 차단돼도 인증할 수 있어요. */ }
}

export function savePendingEmail(email: string, endTime: number) {
    try {
        localStorage.setItem(key, JSON.stringify({ endTime, email }));
        expirePendingEmail();
    } catch { /* 메모리에서 계속해요. */ }
}

export function clearPendingEmail(email: string | null, endTime: number) {
    try {
        const value = readPendingEmail();
        // 다른 탭에서 다시 발급받은 코드를 지우지 않아요.
        if (value && value.email === email && value.endTime === endTime) localStorage.removeItem(key);
        expirePendingEmail();
    } catch { /* 브라우저 저장이 차단돼도 인증할 수 있어요. */ }
}
