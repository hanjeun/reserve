import PropTypes from 'prop-types';
import { useContext } from 'react';
import { QueryClientContext } from '@tanstack/react-query';
import PageContainer from '../common/PageContainer';
import StoreCardSkeleton from '../common/StoreCardSkeleton';
import StoreListRowSkeleton from '../store/StoreListRowSkeleton';
import { ListingToolbarSkeleton, RefreshToolbarSkeleton } from './routeSkeletonParts';
import { STORE_LIST_PAGE_SIZE } from '../../constants/storeListPageSize';
import { resolveViewMode } from '../../utils/viewMode';

export function StoreDirectoryToolbarSkeleton({ region = false, count }) {
    return <ListingToolbarSkeleton className="" region={region} count={count} />;
}
StoreDirectoryToolbarSkeleton.propTypes = { region: PropTypes.bool, count: PropTypes.number };

export function StoreListRouteSkeleton({ pathname = '/stores', search = '' }) {
    const params = new URLSearchParams(search);
    const isList = resolveViewMode(pathname, params, 'cards') === 'list';
    const client = useContext(QueryClientContext);
    // 검색 조건 해석은 목록을 읽은 쿼리에 맡겨 첫 화면에서 전체 필터 코드를 불러오지 않아요.
    const state = client?.getQueryCache().find({
        queryKey: ['stores', 'list'], exact: false,
        predicate: query => query.meta?.matchesStoreList?.(params, query.queryKey[2]) === true,
    })?.state;
    const stores = state?.status === 'success' && !state.isInvalidated && Array.isArray(state.data?.content)
        ? state.data.content.slice(0, STORE_LIST_PAGE_SIZE) : undefined;
    const count = stores?.length ?? STORE_LIST_PAGE_SIZE;
    return <PageContainer size="xl" paddingTop="16px" className="reserve-explore-page">
        <StoreDirectoryToolbarSkeleton region count={null} />
        <RefreshToolbarSkeleton search />
        <div className={isList ? 'reserve-store-list-rows' : 'rsv-store-grid'}>
            {isList ? <StoreListRowSkeleton count={count} stores={stores} /> : <StoreCardSkeleton count={count} stores={stores} />}
        </div>
    </PageContainer>;
}
StoreListRouteSkeleton.propTypes = { pathname: PropTypes.string, search: PropTypes.string };
