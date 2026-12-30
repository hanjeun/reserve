import api from '../api/axios';
import { API_ENDPOINTS } from '../constants';
import useAuthStore from '../store/useAuthStore';

export const LOGOUT_UNCONFIRMED = '이 기기에서 로그아웃했어요. 서버 연결은 확인하지 못했어요.';

export async function logoutSession(revision: number) {
    const initial = useAuthStore.getState();
    if (initial.isLoggingOut || initial.sessionRevision !== revision || initial.user?.id == null) return 'stale';
    initial.setLoggingOut(true);
    let confirmed = true;
    try {
        // 로그아웃이 인증 갱신을 시작하거나 공용 응답 제한까지 지연되지 않게 해요.
        await api.post(API_ENDPOINTS.AUTH.LOGOUT, undefined, { timeout: 8000, skipAuthRefresh: true });
    } catch {
        confirmed = false;
    }
    const current = useAuthStore.getState();
    if (current.sessionRevision !== revision || current.user?.id !== initial.user.id) return 'stale';
    current.logout();
    return confirmed ? 'confirmed' : 'unconfirmed';
}
