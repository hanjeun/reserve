import { STORE_LIST_PAGE_SIZE } from '../constants/storeListPageSize';
import { readDiscoveryRegion, validDiscoveryRegion } from './discoveryRegion';
import { normalizeListQueryParams } from './listQueryParams';
import { lastQueryPage, readQueryPage, readQuerySelection } from './querySelection';

export const readStorePage = (value: string | null) => readQueryPage(value, lastQueryPage(STORE_LIST_PAGE_SIZE));

// 골격과 본문이 같은 검색 조건과 페이지의 사진만 참조해요.
export function storeListParams(params: URLSearchParams, region: string, distanceKey?: string) {
    const normalized = normalizeListQueryParams('/stores', params, distanceKey);
    const sort = normalized.get('sort') || 'recommended';
    return {
        keyword: (normalized.get('keyword') || '').trim(),
        sort,
        distanceKey: sort === 'distance' ? distanceKey : undefined,
        domain: readQuerySelection('domain', normalized.get('domain')) || '',
        region, page: readStorePage(params.get('page')) - 1, size: STORE_LIST_PAGE_SIZE,
    };
}

export const storeListMeta = {
    matchesStoreList(params: URLSearchParams, filters: ReturnType<typeof storeListParams>) {
        const region = validDiscoveryRegion(params.get('region')) ?? readDiscoveryRegion();
        const expected = storeListParams(params, region, filters.distanceKey);
        return (Object.keys(expected) as Array<keyof typeof expected>).every(key => filters[key] === expected[key]);
    },
};
