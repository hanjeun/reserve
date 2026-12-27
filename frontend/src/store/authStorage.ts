import type { MemberRole } from '../services';

type StoredAccount = { id: number; role: MemberRole };
type StoredAuth = { user: StoredAccount | null; isLoggedIn: boolean };

// 탭 간 계정 전환만 구분해요. 저장된 값으로 로그인이나 권한을 복원하지 않아요.
export function accountHint(value: unknown): StoredAccount | null {
    if (!value || typeof value !== 'object' || !('id' in value) || !('role' in value)) return null;
    const { id, role } = value;
    if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1
        || (role !== 'USER' && role !== 'BUSINESS' && role !== 'ADMIN')) return null;
    return { id, role };
}

export function storedAuth(user: unknown): StoredAuth {
    const account = accountHint(user);
    return { user: account, isLoggedIn: account !== null };
}

export function readStoredAuth(value: unknown): StoredAuth {
    if (!value || typeof value !== 'object' || !('isLoggedIn' in value) || value.isLoggedIn !== true
        || !('user' in value)) return storedAuth(null);
    return storedAuth(value.user);
}
