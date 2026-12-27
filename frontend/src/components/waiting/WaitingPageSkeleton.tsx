import LoadingStatus from '../common/LoadingStatus';
import ListingContent from '../common/ListingContent';
import ListingControlsSkeleton from '../common/ListingControlsSkeleton';
import StoreCardSkeleton from '../common/StoreCardSkeleton';
import StoreListRowSkeleton from '../store/StoreListRowSkeleton';
import PageContainer from '../common/PageContainer';
import { RefreshToolbarSkeleton } from '../layout/routeSkeletonParts';
import IconToolSkeleton from '../common/IconToolSkeleton';
import useAuthStore from '../../store/useAuthStore';

type Props = { view?: 'cards' | 'list' };

// 첫 화면에 필요한 공개 목록 골격은 업무용 Card·명단 골격을 가져오지 않는다.
export function WaitingStoresContentSkeleton({ view = 'cards' }: Props) {
    const showFavorite = useAuthStore(state => state.isLoggedIn);
    return <div className={view === 'cards' ? 'rsv-store-grid' : 'reserve-store-list-rows'} aria-hidden="true">
        {view === 'cards'
            ? <StoreCardSkeleton count={4} showFavorite={showFavorite} extraTools={<IconToolSkeleton />} />
            : <StoreListRowSkeleton count={4} showFavorite={showFavorite} extraTools={<IconToolSkeleton />} />}
    </div>;
}

export function WaitingStoresSkeleton({ view = 'cards' }: Props) {
    return <LoadingStatus aria-label="웨이팅 가게를 불러오는 중" aria-busy="true">
        <ListingControlsSkeleton count={0} region />
        <RefreshToolbarSkeleton search />
        <ListingContent><WaitingStoresContentSkeleton view={view} /></ListingContent>
    </LoadingStatus>;
}

/** 라우트 청크와 첫 데이터 조회가 필터·목록의 같은 골격을 사용한다. */
export function WaitingPageSkeleton({ view = 'cards' }: Props) {
    return <PageContainer size="xl" paddingTop="16px" className="reserve-explore-page" aria-label="웨이팅 가게를 불러오는 중">
        <WaitingStoresSkeleton view={view} />
    </PageContainer>;
}
