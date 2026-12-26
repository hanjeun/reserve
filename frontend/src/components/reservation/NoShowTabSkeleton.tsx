import AdminTableSkeleton from '../common/AdminTableSkeleton';
import FilterToolbarSkeleton from '../common/FilterToolbarSkeleton';
import LoadingStatus from '../common/LoadingStatus';
import { ReservationCardSkeleton, ReservationSummaryCardSkeleton } from '../common/Skeletons';
import { ListingToolbarSkeleton, SegmentedControlSkeleton } from '../layout/routeSkeletonParts';

export default function NoShowTabSkeleton({ params }: { params: URLSearchParams }) {
    const members = params.get('noShowSection') === 'members';
    const cards = params.get('noShowView') === 'cards';
    return <LoadingStatus aria-label="노쇼 관리 내역을 불러오는 중" aria-busy="true">
        <div style={{ marginBottom: 20 }}><SegmentedControlSkeleton value={members ? 'members' : 'reservations'}
            options={[{ value: 'reservations', label: '노쇼 예약' }, { value: 'members', label: '노쇼 인원' }]} /></div>
        <div className="reserve-no-show-tab" aria-hidden="true">
            {members ? <>
                <FilterToolbarSkeleton selects={[{ key: 'noShowMemberStore' }]} search={{}} />
                <AdminTableSkeleton />
            </> : <>
                <ListingToolbarSkeleton />
                <FilterToolbarSkeleton search={{}} />
                {cards ? <ReservationSummaryCardSkeleton count={5} /> : <ReservationCardSkeleton count={5} />}
            </>}
        </div>
    </LoadingStatus>;
}
