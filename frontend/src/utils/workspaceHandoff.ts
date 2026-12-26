import type { Location } from 'react-router';
import type useUnifiedSearch from '../hooks/useUnifiedSearch';
import useAuthStore from '../store/useAuthStore';

type Search = ReturnType<typeof useUnifiedSearch>['workspace'];
type Source = Pick<NonNullable<Search>, 'ownerId' | 'revision' | 'role' | 'term'>;
type Target = { id: number; field: string; key: string };
type Handoff = Source & { token: string; path: string; item: Target; keyword: string };

// 주소나 브라우저 기록에는 임의 식별자만 남기고 검색어는 현재 계정의 메모리에만 둬요.
let current: Handoff | null;
let unsubscribe: (() => void) | undefined;
const sameSession = (auth: ReturnType<typeof useAuthStore.getState>, entry: Source) => auth.isLoggedIn && !auth.authRestoring && !auth.isLoggingOut
    && auth.user?.termsAgreed !== false && auth.user?.id === entry.ownerId && auth.user?.role === entry.role
    && auth.sessionRevision === entry.revision;

export function saveWorkspaceHandoff(result: Search, path: string, item: Target, keyword: string) {
    if (!result) return null;
    const { ownerId, revision, role, term } = result;
    if (!sameSession(useAuthStore.getState(), result)) return null;
    unsubscribe?.();
    const token = crypto.randomUUID();
    current = { token, ownerId, revision, role, path, item, keyword, term };
    unsubscribe = useAuthStore.subscribe(auth => {
        if (current && !sameSession(auth, current)) {
            current = null;
            unsubscribe?.();
            unsubscribe = undefined;
        }
    });
    return token;
}

export function workspaceHandoff(location: Pick<Location<{ workspaceSearch?: string } | null>, 'state' | 'search' | 'pathname'>) {
    if (!current || location.state?.workspaceSearch !== current.token || !sameSession(useAuthStore.getState(), current)) return null;
    if (location.pathname === '/search') return current;
    const [page, query] = current.path.split('?');
    const params = new URLSearchParams(location.search);
    if (page !== location.pathname || !Array.from(new URLSearchParams(query))
        .every(([key, value]) => params.getAll(key).length === 1 && params.get(key) === value)) return null;
    return current;
}
