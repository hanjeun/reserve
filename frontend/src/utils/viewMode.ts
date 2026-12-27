type ViewMode = 'cards' | 'list';

export const VIEW_MODES = new Set<ViewMode>(['cards', 'list']) as Set<ViewMode> & {
    has(value: string | null): value is ViewMode;
};
export const viewStorageKey = (pathname: string) => `reserve:view-mode:${pathname === '/my-activity' || /^\/profile(?:\/[^/]+)?$/.test(pathname) ? '/my-favorites' : pathname}`;

/** 청크 로딩과 실제 목록이 동일한 URL/탭 저장값 우선순위를 사용한다. */
export function resolveViewMode(pathname: string, searchParams: Pick<URLSearchParams, 'get'>, defaultView: ViewMode): ViewMode {
    const raw = searchParams.get('view');
    if (VIEW_MODES.has(raw)) return raw;
    if (raw !== null) return defaultView;
    try {
        const stored = sessionStorage.getItem(viewStorageKey(pathname));
        if (VIEW_MODES.has(stored)) return stored;
    } catch { /* 저장소가 없으면 경로의 기본 보기로 표시한다. */ }
    return defaultView;
}
