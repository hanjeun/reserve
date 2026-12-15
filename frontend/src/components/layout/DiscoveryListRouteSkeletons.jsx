import PropTypes from 'prop-types';
import PageContainer from '../common/PageContainer';
import StoreCardSkeleton from '../common/StoreCardSkeleton';
import StoreListRowSkeleton from '../store/StoreListRowSkeleton';
import BenefitListSkeleton from '../common/BenefitListSkeleton';
import { StoreNewsPublicToolbarSkeleton } from '../store-news/StoreNewsSkeleton';
import { ListingToolbarSkeleton, RefreshToolbarSkeleton } from './routeSkeletonParts';
import { SERVICE_DOMAIN_FILTER_OPTIONS, SORT_OPTIONS } from '../../constants';
import { STORE_LIST_PAGE_SIZE } from '../../constants/storeListPageSize';
import { readQuerySelection } from '../../utils/querySelection';
import { resolveViewMode } from '../../utils/viewMode';
import useAuthStore from '../../store/useAuthStore';

export function StoreDirectoryToolbarSkeleton({ search, sortOptions = SORT_OPTIONS, fallbackSort = 'recommended', region = false, count }) {
    const params = new URLSearchParams(search);
    const sort = params.get('sort');
    const filters = [
        { value: readQuerySelection('domain', params.get('domain')) || '', options: SERVICE_DOMAIN_FILTER_OPTIONS, className: 'reserve-explore-domain-filter' },
        { value: sortOptions.some(option => option.value === sort) ? sort : fallbackSort, options: sortOptions, className: 'reserve-explore-sort-filter' },
    ];
    return <ListingToolbarSkeleton className="" region={region} count={count} filters={filters} />;
}
StoreDirectoryToolbarSkeleton.propTypes = { search: PropTypes.string, sortOptions: PropTypes.array, fallbackSort: PropTypes.string,
    region: PropTypes.bool, count: PropTypes.number };

export function StoreListRouteSkeleton({ pathname = '/stores', search = '' }) {
    const params = new URLSearchParams(search);
    const isList = resolveViewMode(pathname, params, 'cards') === 'list';
    return <PageContainer size="xl" paddingTop="16px" className="reserve-explore-page">
        <StoreDirectoryToolbarSkeleton search={search} region count={null} />
        <RefreshToolbarSkeleton search />
        <div className={isList ? 'reserve-store-list-rows' : 'rsv-store-grid'}>
            {isList ? <StoreListRowSkeleton count={STORE_LIST_PAGE_SIZE} /> : <StoreCardSkeleton count={STORE_LIST_PAGE_SIZE} />}
        </div>
    </PageContainer>;
}
StoreListRouteSkeleton.propTypes = { pathname: PropTypes.string, search: PropTypes.string };

export function BenefitsRouteSkeleton({ search }) {
    const business = useAuthStore(state => state.user?.role === 'BUSINESS');
    const params = new URLSearchParams(search);
    return <section className="reserve-benefits-page"><StoreNewsPublicToolbarSkeleton business={business} type={readQuerySelection('newsType', params.get('newsType')) || 'ALL'} period={readQuerySelection('period', params.get('period')) === 'ALL' ? 'ALL' : 'ONGOING'} /><section className="reserve-benefits-news">
        <div className="reserve-benefits-news-content"><BenefitListSkeleton /></div>
    </section></section>;
}
BenefitsRouteSkeleton.propTypes = { search: PropTypes.string };
