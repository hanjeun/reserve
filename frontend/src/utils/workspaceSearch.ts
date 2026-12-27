import { SEARCH_GROUP_LIMIT, canSearchPersonal } from '../constants/searchCatalog';

type WorkspaceRole = 'ADMIN' | 'BUSINESS';
type WorkspaceScope = 'mail' | 'admin' | 'business' | 'all';
type WorkspaceAuth = {
    isLoggedIn: boolean;
    authRestoring?: boolean;
    isLoggingOut?: boolean;
    user?: { id?: number; role?: string; termsAgreed?: boolean } | null;
};
type WorkspaceGroups = Record<string, readonly [title: string, route: string, field?: string]>;
type WorkspaceItem = { id: number; type: string; path: string; title: string; description: string };
type WorkspaceGroup = { key: string; items?: unknown; hasMore?: unknown; error?: unknown };

const mail = {
    receivedMail: ['받은 메일', '/admin?tab=mailbox&mailFolder=received'],
    sentMail: ['보낸 메일', '/admin?tab=mailbox&mailFolder=sent'],
    adminInquiries: ['문의 관리', '/admin?tab=inquiries'],
} as const satisfies WorkspaceGroups;
const admin = {
    ...mail,
    adminMembers: ['회원 관리', '/admin?tab=members'],
    adminStores: ['가게 관리', '/admin?tab=stores-admin'],
    adminReservations: ['전체 예약', '/admin?tab=reservations'],
    verifications: ['사업자 인증', '/admin?tab=all'],
    adminAds: ['전체 광고', '/admin?tab=ads'],
} as const satisfies WorkspaceGroups;
const business = {
    ownerReservations: ['내 가게 예약', 'reservations&reservationStore=', 'reservationSearch'],
    customers: ['고객 관리', 'customers&customerStore=', 'customerSearch'],
    noShows: ['노쇼 관리', 'no-show&noShowStore=', 'noShowSearch'],
    noShowMembers: ['노쇼 인원', 'no-show&noShowSection=members&noShowMemberStore=', 'noShowMemberSearch'],
    ownerWaiting: ['내 가게 웨이팅', 'waiting&waitingStore=', 'waitingSearch'],
    ownerAds: ['내 가게 광고', 'ads&advertisementStore=', 'advertisementSearch'],
} as const satisfies WorkspaceGroups;

export function workspaceRole(auth: WorkspaceAuth): WorkspaceRole | null {
    const role = auth.user?.role;
    return canSearchPersonal(auth) && (role === 'ADMIN' || role === 'BUSINESS') ? role : null;
}

export function workspaceIntent(keyword: string, role: WorkspaceRole | null) {
    if (!role) return null;
    const match = /^(메일함?|관리자|사업자)\s+(.+)$/u.exec(keyword.trim());
    if (!match) return null;
    const scope: WorkspaceScope = match[1] === '사업자' ? 'business' : match[1] === '관리자' ? 'admin' : 'mail';
    return { scope, term: match[2].trim(), allowed: scope === 'business' || role === 'ADMIN' };
}

function allowedGroups(role: WorkspaceRole, scope: WorkspaceScope): WorkspaceGroups {
    if (role === 'ADMIN') {
        if (scope === 'mail') return mail;
        if (scope === 'admin') return admin;
        if (scope === 'all') return { ...admin, ...business };
    }
    if (scope === 'business' && role === 'ADMIN' || role === 'BUSINESS' && ['business', 'all'].includes(scope)) return business;
    return {};
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}

function validItem(key: string, item: unknown, route: string): item is WorkspaceItem {
    if (!isRecord(item) || typeof item.id !== 'number' || !Number.isSafeInteger(item.id) || item.id < 1 || item.type !== key
        || typeof item.title !== 'string' || !item.title.trim() || item.title.length > 200
        || typeof item.description !== 'string' || item.description.length > 200) return false;
    if (Object.hasOwn(admin, key)) return item.path === route;
    const path = '/business?tab=' + route + item.id;
    if (key === 'noShows') return ['UNCONFIRMED', 'NO_SHOW'].some(status => item.path === path + '&noShowStatus=' + status);
    return item.path === path + (key === 'ownerWaiting' ? '&waitingStatus=all' : '');
}

export function normalizeWorkspaceResponse(data: unknown, keyword: string, role: WorkspaceRole, scope: WorkspaceScope) {
    const allowed = allowedGroups(role, scope);
    const entries = Object.entries(allowed);
    const sources: unknown = isRecord(data) && data.keyword === keyword ? data.groups : null;
    if (!entries.length || !Array.isArray(sources) || sources.length !== entries.length
        || !sources.every((group: unknown): group is WorkspaceGroup =>
            isRecord(group) && typeof group.key === 'string' && Object.hasOwn(allowed, group.key))) {
        throw Object.assign(new Error('업무 검색 권한과 결과를 확인할 수 없어요.'), { isInvalidSearchResponse: true });
    }
    const groups = entries.map(([key, [title, route, field = 'search']]) => {
        const matches = sources.filter(group => group.key === key);
        const source = matches.length === 1 && matches[0];
        if (!source || source.error != null || !Array.isArray(source.items) || source.items.length > SEARCH_GROUP_LIMIT
                || typeof source.hasMore !== 'boolean' || !source.items.every((item: unknown): item is WorkspaceItem => validItem(key, item, route))
                || new Set(source.items.map(item => item.id)).size !== source.items.length) {
            return { key, title, items: [], hasMore: false, error: { status: 503 } };
        }
        return { key, title, hasMore: source.hasMore, items: source.items.map(({ id, path, title, description }) => ({
            id, path, title, description, workspace: { field, key, id },
        })) };
    });
    return { keyword, groups };
}
