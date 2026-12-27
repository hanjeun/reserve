import { useCallback, useSyncExternalStore } from 'react';
import { hasOwnerAccess } from '../constants/roles';
import useAuthStore from '../store/useAuthStore';
import type { Id } from '../services';

type DraftOwner = { id?: Id | null; role?: string } | null | undefined;
type Notice = { success: (options: { key: string; content: string }) => void };

const STORAGE_PREFIX = 'reserve:store-draft:auto-save:member:';
const memorySettings = new Map<string, boolean>();
const listeners = new Set<() => void>();
const PERSONAL_PREFIX = `${STORAGE_PREFIX}space:`;
const preferenceKey = (user: DraftOwner) => {
    if (user?.id == null) return null;
    if (user.role === 'USER') return `${PERSONAL_PREFIX}${user.id}`;
    return hasOwnerAccess(user.role) ? `${STORAGE_PREFIX}${user.id}` : null;
};
const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
};
const emit = () => listeners.forEach(listener => listener());
const readPreference = (key: string | null) => {
    if (!key) return false;
    if (memorySettings.has(key)) return memorySettings.get(key)!;
    const defaultEnabled = !key.startsWith(PERSONAL_PREFIX);
    try {
        const stored = localStorage.getItem(key);
        return stored === null ? defaultEnabled : stored === 'true';
    } catch { return defaultEnabled; }
};

// 초안과 같은 계정·브라우저 범위의 설정이다. 다른 계정이나 기기로 동기화하지 않는다.
export const getStoreDraftAutoSaveEnabled = (user: DraftOwner) => readPreference(preferenceKey(user));

export const showStoreDraftAutoSaveNotice = (message: Notice, enabled: boolean, personal = false) => message.success({
    key: 'account-preference:storeDraft',
    content: `${personal ? '공간' : '가게'} 자동 임시저장을 ${enabled ? '켰어요' : '껐어요'}.`,
});

if (typeof window !== 'undefined') {
    window.addEventListener('storage', event => {
        if (event.key !== null && !event.key?.startsWith(STORAGE_PREFIX)) return;
        try { if (event.storageArea !== localStorage) return; }
        catch { return; }
        if (event.key === null) memorySettings.clear();
        else memorySettings.delete(event.key);
        emit();
    });
}

export default function useStoreDraftPreferences(user: DraftOwner) {
    const key = preferenceKey(user);
    const autoSaveEnabled = useSyncExternalStore(subscribe, () => readPreference(key), () => Boolean(key && !key.startsWith(PERSONAL_PREFIX)));
    const setAutoSaveEnabled = useCallback((enabled: boolean) => {
        if (!key || preferenceKey(useAuthStore.getState().user) !== key) return false;
        const value = Boolean(enabled);
        try {
            localStorage.setItem(key, String(value));
            memorySettings.delete(key);
        } catch { memorySettings.set(key, value); }
        emit();
        return true;
    }, [key]);
    return { autoSaveEnabled, setAutoSaveEnabled };
}
