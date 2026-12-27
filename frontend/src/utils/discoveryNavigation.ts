import { DISCOVERY_NAV_ITEMS, isDiscoveryRootPath } from '../constants/discovery';

type ScrollPosition = { left: number; top: number };
type Snapshot = { search: string; position: ScrollPosition | null };
type TabLocation = { pathname: string; search?: string };

const STORAGE_PREFIX = 'reserve:discovery-tab:v1:';
const snapshots = new Map<string, Snapshot | null>();

export const discoveryPath = (pathname: string) => {
    let end = pathname.length;
    while (end > 0 && pathname[end - 1] === '/') end -= 1;
    return pathname.slice(0, end) || '/';
};
const tabPaths = new Set<string>(DISCOVERY_NAV_ITEMS.map(item => item.to));
const positionOf = (position?: ScrollPosition | null) => position && Number.isFinite(position.left) && Number.isFinite(position.top)
    ? { left: Math.max(0, position.left), top: Math.max(0, position.top) } : null;

function snapshotOf(pathname: string) {
    const path = discoveryPath(pathname);
    if (!tabPaths.has(path)) return null;
    if (!snapshots.has(path)) {
        let saved = null;
        try {
            const parsed: Snapshot | null = JSON.parse(sessionStorage.getItem(STORAGE_PREFIX + path)!);
            if (typeof parsed?.search === 'string' && isDiscoveryRootPath(path, parsed.search)) {
                saved = { search: parsed.search, position: positionOf(parsed.position) };
            }
        } catch { /* 세션 설정을 읽을 수 없으면 기본 탭으로 시작한다. */ }
        snapshots.set(path, saved);
    }
    return snapshots.get(path);
}

/* 탭별 URL 옵션을 유지하고 필터 검증·정규화는 해당 페이지가 담당한다. */
export function rememberDiscoveryLocation({ pathname, search = '' }: TabLocation, position?: ScrollPosition | null) {
    const path = discoveryPath(pathname);
    if (!isDiscoveryRootPath(path, search)) return;
    const previous = snapshotOf(path);
    const next = {
        search,
        position: position === undefined
            ? (previous?.search === search ? previous.position : null)
            : positionOf(position),
    };
    snapshots.set(path, next);
    try { sessionStorage.setItem(STORAGE_PREFIX + path, JSON.stringify(next)); } catch { /* 저장소를 쓸 수 없으면 메모리 값만 유지한다. */ }
}

export function discoveryTabDestination(pathname: string, currentLocation?: TabLocation | null) {
    const path = discoveryPath(pathname);
    const current = currentLocation && discoveryPath(currentLocation.pathname) === path
        && isDiscoveryRootPath(path, currentLocation.search);
    return { pathname: path, search: current ? currentLocation.search : (snapshotOf(path)?.search ?? '') };
}

export function discoveryScrollPosition({ pathname, search = '' }: TabLocation) {
    if (!isDiscoveryRootPath(pathname, search)) return null;
    const snapshot = snapshotOf(pathname);
    return snapshot?.search === search ? snapshot.position : null;
}

export function discoveryTabMotion(from: string, to: string) {
    const previous = DISCOVERY_NAV_ITEMS.findIndex(item => item.to === discoveryPath(from));
    const next = DISCOVERY_NAV_ITEMS.findIndex(item => item.to === discoveryPath(to));
    if (previous < 0 || next < 0 || previous === next) return undefined;
    return next > previous ? 'from-right' : 'from-left';
}
