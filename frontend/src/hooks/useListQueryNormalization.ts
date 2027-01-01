import { useCallback, useContext, useEffect, useMemo } from 'react';
import { useLocation, useNavigate, useSearchParams, type NavigateOptions } from 'react-router-dom';
import { DiscoveryPreviewContext } from '../components/layout/discoveryPreviewContext';
import { WorkspaceActivityContext } from '../components/layout/workspaceActivity';
import { normalizeListQueryParams, orderListQueryParams } from '../utils/listQueryParams';
import { writeQuerySelection } from '../utils/querySelection';

type Change = URLSearchParams | ((previous: URLSearchParams) => URLSearchParams);
type Update = (change: Change, options?: NavigateOptions) => void;

// 검색 조건만 변경할 때 원래 링크의 위치와 돌아갈 화면 정보를 유지해요.
export function useListSearchParams(): [URLSearchParams, Update] {
    const [params] = useSearchParams();
    const { pathname, hash, state } = useLocation();
    const navigate = useNavigate();
    const preview = useContext(DiscoveryPreviewContext);
    const active = useContext(WorkspaceActivityContext);
    const update = useCallback<Update>((change, options) => {
        if (preview || !active) return;
        const next = typeof change === 'function' ? change(new URLSearchParams(params)) : change;
        const search = orderListQueryParams(pathname, next).toString();
        if (search === params.toString() && (options?.state === undefined || options.state === state)) return;
        navigate({ pathname, search, hash }, { state, ...options });
    }, [active, hash, navigate, params, pathname, preview, state]);
    return [params, update];
}

/** 주소 보정은 새 기록을 만들지 않고 현재 필터·복귀 상태·해시를 보존한다. */
export default function useListQueryNormalization(searchParams: URLSearchParams, resolvedSelections: Record<string, string | number> = {}) {
    const { pathname, hash, state } = useLocation();
    const navigate = useNavigate();
    const preview = useContext(DiscoveryPreviewContext);
    const active = useContext(WorkspaceActivityContext);
    const search = searchParams.toString();
    const selectionsKey = JSON.stringify(resolvedSelections);
    const normalized = useMemo(() => {
        const next = new URLSearchParams(search);
        Object.entries(JSON.parse(selectionsKey)).forEach(([key, value]) => next.set(key, String(writeQuerySelection(key, value))));
        return normalizeListQueryParams(pathname, next, state?.distanceKey);
    }, [pathname, search, selectionsKey, state?.distanceKey]);
    useEffect(() => {
        if (preview || !active || normalized.toString() === search) return;
        navigate({ pathname, search: normalized.size ? `?${normalized}` : '', hash }, { replace: true, state });
    }, [active, hash, navigate, normalized, pathname, preview, search, state]);
    return normalized;
}
