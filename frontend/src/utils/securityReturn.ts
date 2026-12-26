type MemberId = number | string | null | undefined;
type SecurityReturn = { memberId: string; target: string; createdAt: number };
type Panel = HTMLElement | null | undefined;

const KEY = 'reserve.security-return';
const LIFETIME = 5 * 60 * 1000;
const TARGETS = new Set(['setup-password', 'remove-password', 'change-password', 'unlink', 'email', 'social', 'mfa', 'devices']);

// 폼 복귀에만 쓰는 탭별 정보예요. 서버의 본인 확인·소유권 검증을 대신하지 않아요.
export function saveSecurityReturn(memberId: MemberId, target: string) {
    if (memberId == null || !TARGETS.has(target)) return;
    try { sessionStorage.setItem(KEY, JSON.stringify({ memberId: String(memberId), target, createdAt: Date.now() })); }
    catch { /* 저장이 막혀도 인증 요청은 계속할 수 있어요. */ }
}

export function peekSecurityReturn(memberId: MemberId) {
    try {
        const raw = sessionStorage.getItem(KEY);
        const value = (JSON.parse as (text: string | null) => SecurityReturn | null)(raw);
        // 저장값이 없으면 기존 뺄셈 결과가 NaN이 되어 만료 검사에서 제외돼요.
        const age = Date.now() - (value?.createdAt as number);
        return memberId != null && value?.memberId === String(memberId) && TARGETS.has(value.target)
            && Number.isFinite(value.createdAt) && age >= 0 && age <= LIFETIME ? value : null;
    } catch { return null; }
}

export function takeSecurityReturn(memberId: MemberId) {
    const value = peekSecurityReturn(memberId);
    try { sessionStorage.removeItem(KEY); return value; }
    catch { return null; }
}

export function revealSecurityPanel(elementOrRead: Panel | (() => Panel), reducedMotion?: boolean) {
    let second: number | undefined;
    const first = requestAnimationFrame(() => {
        second = requestAnimationFrame(() => {
            const element = typeof elementOrRead === 'function' ? elementOrRead() : elementOrRead;
            if (!element?.isConnected) return;
            element.scrollIntoView?.({ behavior: reducedMotion ? 'instant' : 'smooth', block: 'start' });
            element.focus?.({ preventScroll: true });
        });
    });
    return () => { cancelAnimationFrame(first); if (second != null) cancelAnimationFrame(second); };
}
