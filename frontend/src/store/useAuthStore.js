import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import api from '../api/axios';
import { advanceSession, currentSession, isCurrentSession } from '../api/sessionScope';
import { refreshSessionOnce } from '../api/sessionRefresh';
import useLocationStore from './useLocationStore';
import { clearMemberChatAttachments, resumeChatAttachmentCleanup, waitForChatAttachmentCleanup } from '../utils/chatAttachmentDiskCache';

const STARTUP_AUTH_RETRY_DELAYS_MS = [400, 1200];
let authRestoreRuns = 0;
let sessionProbe;
const restoringDuring = async (set, action) => {
    authRestoreRuns += 1;
    set({ authRestoring: true });
    try { return await action(); }
    finally {
        authRestoreRuns -= 1;
        if (authRestoreRuns === 0) set({ authRestoring: false });
    }
};
const readSession = (epoch, timeout) => {
    if (sessionProbe?.epoch === epoch) return sessionProbe.promise;
    const config = { skipAuthRefresh: true, ...(timeout ? { timeout } : {}) };
    const flight = { epoch };
    flight.promise = (async () => {
        let result = await api.get('/api/auth/session', config);
        if (!isCurrentSession(epoch)) return null;
        if (!result?.member && result?.refreshPossible) {
            await refreshSessionOnce(epoch, () => api.post('/api/auth/refresh', undefined, config));
            if (!isCurrentSession(epoch)) return null;
            result = await api.get('/api/auth/session', config);
        }
        return result?.member ?? null;
    })().finally(() => { if (sessionProbe === flight) sessionProbe = undefined; });
    sessionProbe = flight;
    return flight.promise;
};
const wait = (ms) => new Promise(resolve => setTimeout(resolve, ms));
const isTransientAuthError = (error) => {
    if (error?.isSessionExpired || error?.isStaleSession) return false;
    return error?.status == null || error.status === 408 || error.status === 429 || error.status >= 500;
};

const identity = user => user ? `${user.id ?? user.email}:${user.role}` : 'anonymous';
const applyUser = (set, get, user, force = false, browserRegistrationReference = null) => {
    const previous = get().user;
    const changed = force || identity(previous) !== identity(user);
    const sessionRevision = changed ? advanceSession() : currentSession().epoch;
    if (changed) {
        void clearMemberChatAttachments(previous?.id);
        useLocationStore.getState().setLiveLocation(null);
    }
    set({ user, isLoggedIn: Boolean(user), isLoggingOut: false, sessionRevision,
        ...(changed ? { browserRegistrationReference } : {}) });
};

const useAuthStore = create(
    persist(
        (set, get) => ({
            user: null,
            sessionRevision: currentSession().epoch,
            isLoggedIn: false,
            isLoggingOut: false,
            authRestoring: false,
            browserRegistrationReference: null,

            setLoggingOut: (val) => set({ isLoggingOut: val }),
            withAuthTransition: (action) => restoringDuring(set, action),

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
                if (identity(get().user) === identity(userData)) applyUser(set, get, userData);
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
                if (!get().isLoggedIn && !force) return null;
                const { rethrowTransient = false, timeout } = options;
                const started = currentSession().epoch;
                try {
                    const userData = await readSession(started, timeout);
                    if (!isCurrentSession(started)) return identity(get().user) === identity(userData) ? get().user : null;
                    if (userData?.email) {
                        applyUser(set, get, userData);
                        return userData;
                    }
                    applyUser(set, get, null);
                    return null;
                } catch (err) {
                    if (!isCurrentSession(started)) return null;
                    // 인증 만료(401/403) 또는 세션 만료가 확정된 경우에만 로그아웃 처리
                    // 네트워크 오류 등 일시적인 문제로는 기존 로그인 상태를 유지
                    if (err?.status === 401 || err?.status === 403 || err?.isSessionExpired) {
                        applyUser(set, get, null);
                    } else if (rethrowTransient) {
                        throw err;
                    }
                    return null;
                }
            },

            /**
             * 앱 초기화 시 인증 상태 복구
             */
            initializeAuth: () => restoringDuring(set, async () => {
                for (let attempt = 0; attempt <= STARTUP_AUTH_RETRY_DELAYS_MS.length; attempt += 1) {
                    if (attempt > 0) await wait(STARTUP_AUTH_RETRY_DELAYS_MS[attempt - 1]);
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
            // localStorage에는 UI 표시용 데이터만 저장
            // 실제 인증/권한 검증은 100% 쿠키 토큰에 위임
            partialize: (state) => ({
                user: state.user ? {
                    id:                       state.user.id,
                    name:                     state.user.name,
                    email:                    state.user.email,
                    role:                     state.user.role,
                    profileImage:             state.user.profileImage,
                    profileImageUrl:          state.user.profileImageUrl,   // 소셜 로그인 프로필 URL 없는 필드에 대비
                    emailNotificationEnabled: state.user.emailNotificationEnabled,
                    termsAgreed:              state.user.termsAgreed,
                    phone:                    state.user.phone,
                    status:                   state.user.status,
                    suspendedUntil:           state.user.suspendedUntil,
                    suspendReason:            state.user.suspendReason,
                } : null,
                isLoggedIn: state.isLoggedIn,
            }),
        }
    )
);

// 같은 출처의 다른 탭도 쿠키를 공유한다. 계정이 바뀌면 이전 화면/요청을 폐기하고 서버에서 다시 인증한다.
if (typeof window !== 'undefined') {
    void resumeChatAttachmentCleanup();
    let reloading = false;
    const onStorage = event => {
        if (reloading || (event.key !== 'auth-storage' && event.key !== null)) return;
        let externalUser = null;
        try { externalUser = event.newValue ? JSON.parse(event.newValue)?.state?.user : null; }
        catch { /* 손상된 저장값도 인증 근거로 사용하지 않는다. */ }
        const previous = useAuthStore.getState().user;
        if (identity(externalUser) !== identity(previous)) {
            reloading = true;
            advanceSession();
            // 공유 쿠키가 바뀐 뒤에는 저장된 이전 계정을 다시 쓰지 않고 화면과 입력을 즉시 닫는다.
            document.documentElement.hidden = true;
            void waitForChatAttachmentCleanup(previous?.id).then(() => window.location.reload());
        }
    };
    window.addEventListener('storage', onStorage);
    const onSessionExpired = event => {
        if (isCurrentSession(event.detail?.epoch)) useAuthStore.getState().expireSession();
    };
    window.addEventListener('reserve:session-expired', onSessionExpired);
    const hot = import.meta.hot;
    hot?.dispose(() => {
        window.removeEventListener('storage', onStorage);
        window.removeEventListener('reserve:session-expired', onSessionExpired);
    });
}

export default useAuthStore;
