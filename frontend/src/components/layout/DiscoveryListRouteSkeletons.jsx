import PropTypes from 'prop-types';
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
    return <PageContainer size="xl" paddingTop="16px" className="reserve-explore-page">
        <StoreDirectoryToolbarSkeleton region count={null} />
        <RefreshToolbarSkeleton search />
        <div className={isList ? 'reserve-store-list-rows' : 'rsv-store-grid'}>
            {isList ? <StoreListRowSkeleton count={STORE_LIST_PAGE_SIZE} /> : <StoreCardSkeleton count={STORE_LIST_PAGE_SIZE} />}
        </div>
    </PageContainer>;
}
StoreListRouteSkeleton.propTypes = { pathname: PropTypes.string, search: PropTypes.string };
