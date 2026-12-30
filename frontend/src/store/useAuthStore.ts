import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { advanceSession, currentSession, isCurrentSession, sessionFailure } from '../api/sessionScope';
import { needsSessionCheck, readSession, requireSessionCheck } from '../api/sessionProbe';
import { readStoredAuth, storedAuth } from './authStorage';
import useLocationStore from './useLocationStore';
import { clearMemberChatAttachments, resumeChatAttachmentCleanup, waitForChatAttachmentCleanup } from '../utils/chatAttachmentDiskCache';

import type { StoreApi } from 'zustand';
import type memberService from '../services/memberService';

type Member = Awaited<ReturnType<typeof memberService.getMe>>;
type Account = ReturnType<typeof readStoredAuth>['user'];
type LoginOptions = { browserRegistrationReference?: string | null };
type AuthState = {
    user: Member | null;
    storedAccount: Account;
    sessionRevision: number;
    isLoggedIn: boolean;
    isLoggingOut: boolean;
    authRestoring: boolean;
    browserRegistrationReference: string | null;
    setLoggingOut: (value: boolean) => void;
    withAuthTransition: <T>(action: () => Promise<T>) => Promise<T>;
    expireSession: () => void;
    login: (user: Member, options?: LoginOptions) => void;
    clearBrowserRegistration: () => void;
    updateUser: (user: Member) => void;
    logout: () => void;
    checkAuth: (force?: boolean, options?: { rethrowTransient?: boolean; timeout?: number }) => Promise<Member | null>;
    initializeAuth: () => Promise<Member | null>;
};
type SetAuth = StoreApi<AuthState>['setState'];

const preferences = ['name', 'emailNotificationEnabled', 'marketingAgreed', 'termsAgreed'] as const;
const address = ['latitude', 'longitude', 'locationAddress', 'locationZipCode', 'locationAddressDetail'] as const;
type ProfileVersions = Partial<Record<typeof preferences[number] | typeof address[number], number>>;
// 조회 중 설정을 켰다가 다시 꺼도 마지막 저장이 우선해요. 같은 요청은 최초 조회 시점을 공유해요.
const probeStart = new WeakMap<Promise<Member | null>, ProfileVersions>();
let profileVersions: ProfileVersions = {};
const mergeProfile = (received: Member, before?: ProfileVersions, current?: Member | null): Member => {
    if (!before || !current || current.id !== received.id || current.role !== received.role) return received;
    const changed = (key: keyof ProfileVersions) => before[key] !== profileVersions[key];
    const fields = [...preferences.filter(changed), ...(address.some(changed) ? address : [])];
    if (!fields.length) return received;
    return { ...received, ...Object.fromEntries(fields.map(field => [field, current[field]])) };
};

const STARTUP_AUTH_RETRY_DELAYS_MS = [400, 1200];
let authRestoreRuns = 0;
const restoringDuring = async <T>(set: SetAuth, get: () => AuthState, action: () => Promise<T>) => {
    authRestoreRuns += 1;
    set({ authRestoring: true });
    try { return await action(); }
    finally {
        authRestoreRuns -= 1;
        if (authRestoreRuns === 0 && get().authRestoring) set({ authRestoring: false });
    }
};
const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
const isTransientAuthError = (failure: unknown) => {
    const error = sessionFailure(failure);
    if (error?.isSessionExpired || error?.isStaleSession) return false;
    return error?.status == null || error.status === 408 || error.status === 429 || error.status >= 500;
};

const identity = (user: Member | Account) => user ? `${user.id ?? ('email' in user ? user.email : undefined)}:${user.role}` : 'anonymous';
const applyUser = (set: SetAuth, get: () => AuthState, user: Member | null, force = false,
    browserRegistrationReference: string | null = null) => {
    const { user: previous, storedAccount } = get();
    const changed = force || identity(previous) !== identity(user);
    const sessionRevision = changed ? advanceSession() : currentSession().epoch;
    if (storedAccount && identity(storedAccount) !== identity(user)) void clearMemberChatAttachments(storedAccount.id);
    if (changed) {
        profileVersions = {};
        void clearMemberChatAttachments(previous?.id);
        useLocationStore.getState().setLiveLocation(null);
    }
    set({ user, storedAccount: null, isLoggedIn: Boolean(user), isLoggingOut: false, sessionRevision,
        ...(changed ? { browserRegistrationReference } : {}) });
};

const useAuthStore = create<AuthState>()(
    persist(
        (set, get) => ({
            user: null,
            storedAccount: null,
            sessionRevision: currentSession().epoch,
            isLoggedIn: false,
            isLoggingOut: false,
            authRestoring: false,
            browserRegistrationReference: null,

            setLoggingOut: (val) => set({ isLoggingOut: val }),
            withAuthTransition: (action) => restoringDuring(set, get, action),

            expireSession: () => { set({ authRestoring: false }); applyUser(set, get, null); },

            login: (userData, { browserRegistrationReference = null } = {}) => {
                set({ authRestoring: false });
                applyUser(set, get, userData, true, browserRegistrationReference);
            },
            clearBrowserRegistration: () => {
                if (get().browserRegistrationReference) set({ browserRegistrationReference: null });
            },

            // 프로필 표시 갱신은 새 로그인과 다르다. 다른 계정의 늦은 콜백은 반영하지 않는다.
            updateUser: (userData) => {
                const { user, isLoggingOut } = get();
                if (isLoggingOut || !user || identity(user) !== identity(userData)) return;
                for (const field of [...preferences, ...address]) {
                    if (user[field] !== userData[field]) profileVersions[field] = (profileVersions[field] ?? 0) + 1;
                }
                applyUser(set, get, userData);
            },

            logout: () => {
                set({ authRestoring: false });
                applyUser(set, get, null, true);
                localStorage.removeItem('auth-storage');
            },

            /**
             * 인증 상태 확인
             * force=true면 서버에 무조건 요청
             */
            checkAuth: async (force = false, options = {}) => {
                if (get().isLoggingOut || (!get().isLoggedIn && !force)) return null;
                const { rethrowTransient = false, timeout } = options;
                const started = currentSession().epoch;
                try {
                    const probe = readSession(started, timeout);
                    if (!probeStart.has(probe)) probeStart.set(probe, { ...profileVersions });
                    const userData = await probe;
                    // 로그아웃 요청 중에는 앞서 출발한 세션 확인이 화면을 다시 열지 않게 해요.
                    if (get().isLoggingOut) return null;
                    if (!isCurrentSession(started)) return identity(get().user) === identity(userData) ? get().user : null;
                    if (userData?.email) {
                        const member = mergeProfile(userData, probeStart.get(probe), get().user);
                        applyUser(set, get, member);
                        return member;
                    }
                    applyUser(set, get, null);
                    return null;
                } catch (failure) {
                    if (get().isLoggingOut || !isCurrentSession(started)) return null;
                    const err = sessionFailure(failure);
                    // 인증 만료(401/403) 또는 세션 만료가 확정된 경우에만 로그아웃 처리
                    // 네트워크 오류 등 일시적인 문제로는 기존 로그인 상태를 유지
                    if (err?.status === 401 || err?.status === 403 || err?.isSessionExpired) {
                        applyUser(set, get, null);
                    } else if (rethrowTransient) {
                        throw failure;
                    }
                    return null;
                }
            },

            /**
             * 앱 초기화 시 인증 상태 복구
             */
            initializeAuth: () => restoringDuring(set, get, async () => {
                const started = currentSession().epoch;
                for (let attempt = 0; attempt <= STARTUP_AUTH_RETRY_DELAYS_MS.length; attempt += 1) {
                    if (attempt > 0) {
                        await wait(STARTUP_AUTH_RETRY_DELAYS_MS[attempt - 1]);
                        if (!isCurrentSession(started)) return null;
                    }
                    try {
                        return await get().checkAuth(true, { rethrowTransient: true, timeout: 8000 });
                    } catch (error) {
                        if (!isTransientAuthError(error) || attempt === STARTUP_AUTH_RETRY_DELAYS_MS.length) {
                            return null;
                        }
                    }
                }
                return null;
            }),
        }),
        {
            name: 'auth-storage',
            version: 1,
            migrate: readStoredAuth,
            // 서버 확인 전에는 다른 탭에 로그아웃으로 전파하지 않도록 이전 계정 표지만 유지해요.
            partialize: state => storedAuth(state.user ?? state.storedAccount),
            merge: (saved, current) => ({ ...current, storedAccount: readStoredAuth(saved).user }),
        }
    )
);

// 같은 출처의 다른 탭도 쿠키를 공유한다. 계정이 바뀌면 이전 화면/요청을 폐기하고 서버에서 다시 인증한다.
if (typeof window !== 'undefined') {
    void resumeChatAttachmentCleanup();
    let reloading = false;
    const onStorage = (event: StorageEvent) => {
        if (reloading || (event.key !== 'auth-storage' && event.key !== null)) return;
        let externalUser: Account = null;
        try { externalUser = event.newValue ? readStoredAuth(JSON.parse(event.newValue)?.state).user : null; }
        catch { /* 손상된 저장값도 인증 근거로 사용하지 않는다. */ }
        const state = useAuthStore.getState();
        const previous = state.user ?? state.storedAccount;
        if (identity(externalUser) !== identity(previous)) {
            reloading = true;
            advanceSession();
            // 공유 쿠키가 바뀐 뒤에는 저장된 이전 계정을 다시 쓰지 않고 화면과 입력을 즉시 닫는다.
            document.documentElement.hidden = true;
            void waitForChatAttachmentCleanup(previous?.id).then(() => window.location.reload());
        }
    };
    window.addEventListener('storage', onStorage);
    const suspend = () => {
        const state = useAuthStore.getState();
        if (state.isLoggedIn) requireSessionCheck(state.sessionRevision);
    };
    const retryStoredSession = () => {
        const state = useAuthStore.getState();
        if (!reloading && !state.authRestoring && !state.isLoggingOut && state.storedAccount
            && needsSessionCheck(state.sessionRevision)) void state.initializeAuth();
    };
    const onVisibility = () => { if (document.hidden) suspend(); else retryStoredSession(); };
    window.addEventListener('offline', suspend);
    window.addEventListener('online', retryStoredSession);
    document.addEventListener('visibilitychange', onVisibility);
    const onSessionExpired = (event: Event) => {
        if (event instanceof CustomEvent && isCurrentSession(event.detail?.epoch)) useAuthStore.getState().expireSession();
    };
    window.addEventListener('reserve:session-expired', onSessionExpired);
    const hot = import.meta.hot;
    hot?.dispose(() => {
        window.removeEventListener('storage', onStorage);
        window.removeEventListener('offline', suspend);
        window.removeEventListener('online', retryStoredSession);
        document.removeEventListener('visibilitychange', onVisibility);
        window.removeEventListener('reserve:session-expired', onSessionExpired);
    });
}

export default useAuthStore;
