import { useCallback, useContext, useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { DiscoveryPreviewContext } from '../components/layout/discoveryPreviewContext';
import { WorkspaceActivityContext } from '../components/layout/workspaceActivity';
import { VIEW_MODES, viewStorageKey, resolveViewMode } from '../utils/viewMode';
import { normalizeListQueryParams, orderListQueryParams } from '../utils/listQueryParams';
import { readDiscoveryRegion } from '../utils/discoveryRegion';

type ViewMode = ReturnType<typeof resolveViewMode>;

const writeStoredView = (storageKey: string, view: ViewMode) => {
    try {
        sessionStorage.setItem(storageKey, view);
    } catch {
        // 시크릿 모드·저장소 제한에서는 URL 계약만 유지한다.
    }
};

const viewQueryParams = (pathname: string, params: URLSearchParams, view: ViewMode, distanceKey?: string) => {
    const selected = new URLSearchParams(params);
    selected.set('view', view);
    const next = normalizeListQueryParams(pathname, selected, distanceKey);
    const path = pathname.replace(/\/+$/, '').toLowerCase();
    if ((path === '/stores' || path === '/waiting') && !next.has('region')) {
        next.set('region', readDiscoveryRegion() || 'all');
        return orderListQueryParams(path, next);
    }
    if (path === '/my-reservations' && next.get('tab') !== 'waiting' && !next.has('page')) {
        next.set('page', '1');
        return orderListQueryParams(path, next);
    }
    return next;
};

/** 보기 전환은 기존 필터와 유입 파라미터를 보존한다. */
export default function useViewModeParam(searchParams: URLSearchParams, defaultView: ViewMode): [ViewMode, (view: ViewMode) => void] {
    const preview = useContext(DiscoveryPreviewContext);
    const active = useContext(WorkspaceActivityContext);
    const { pathname, hash, state } = useLocation();
    const navigate = useNavigate();
    const storageKey = viewStorageKey(pathname);
    // URL 값이 아예 없을 때만 같은 탭의 마지막 보기를 복원한다. 잘못된 URL 값까지
    // 저장된 보기로 대체하면 공유 링크가 이전 화면 상태에 따라 달라진다.
    const view = resolveViewMode(pathname, searchParams, defaultView);
    const search = searchParams.toString();

    useEffect(() => {
        if (preview || !active) return;
        const normalized = viewQueryParams(pathname, searchParams, view, state?.distanceKey);
        writeStoredView(storageKey, view);
        if (normalized.toString() === search) return;
        navigate({ pathname, search: normalized.size ? `?${normalized}` : '', hash }, { replace: true, state });
    }, [active, hash, navigate, pathname, preview, search, searchParams, state, storageKey, view]);

    const setView = useCallback((nextView: ViewMode) => {
        if (!active || preview || !VIEW_MODES.has(nextView) || view === nextView) return;
        writeStoredView(storageKey, nextView);
        const next = viewQueryParams(pathname, searchParams, nextView, state?.distanceKey);
        navigate({ pathname, search: next.size ? `?${next}` : '', hash }, { state });
    }, [active, hash, navigate, pathname, preview, searchParams, state, storageKey, view]);

    return [view, setView];
}
