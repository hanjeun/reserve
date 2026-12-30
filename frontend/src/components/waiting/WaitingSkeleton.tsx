import type { WaitingIntake } from '../../services/waitingService';
import Bone from '../common/Bone';
import SkeletonText from '../common/SkeletonText';
import Card from '../common/Card';
import Button from '../common/Button';
import LoadingStatus from '../common/LoadingStatus';
import ListingControlsSkeleton from '../common/ListingControlsSkeleton';
import { RefreshToolbarSkeleton } from '../layout/routeSkeletonParts';
import { radius } from '../../styles/tokens';
import IconToolSkeleton from '../common/IconToolSkeleton';
import ListingContent from '../common/ListingContent';
import { MyReservationCardSkeleton, ReservationSummaryCardSkeleton } from '../common/Skeletons';

type ViewProps = { view?: 'list' | 'cards' };
type TabProps = ViewProps & { intakeMode?: WaitingIntake; paused?: boolean; showFilters?: boolean };

export const MY_WAITING_HELP = '열려 있는 동안 대기 현황이 자동으로 갱신돼요. 입장·취소한 내역은 당일에 확인할 수 있어요.';

/** 사업자 명단과 고객의 예약형 목록은 각 화면과 같은 골격을 사용한다. */
export function WaitingListSkeleton({ view = 'list', count = 3, personal = false }: ViewProps & { count?: number; personal?: boolean }) {
    const cards = view === 'cards';
    if (personal) return cards ? <ReservationSummaryCardSkeleton count={count} showPrice={false} />
        : <MyReservationCardSkeleton count={count} actionCount={2} showPrice={false} />;
    const content = <>
        <div className="reserve-waiting-entry-content">
            <div className="reserve-waiting-entry-head" style={{ minHeight: cards ? 28 : 24 }}>
                <Bone width={44} height={cards ? 20 : 16} />
                <Bone width={62} height={24} borderRadius={6} />
            </div>
            <div className="reserve-waiting-name" style={{ minHeight: cards ? 24 : 20 }}>
                <Bone width={92} height={cards ? 15 : 13} style={{ maxWidth: '65%' }} />
                <Bone width={28} height={13} />
            </div>
            <div className="reserve-waiting-times" style={{ minHeight: 18, alignItems: 'center' }}><Bone width={86} height={12} /></div>
        </div>
        <div className="reserve-waiting-actions">
            <Bone width={50} height={36} borderRadius={radius.md} />
            <Bone width={50} height={36} borderRadius={radius.md} />
        </div>
    </>;
    return <ul className={`reserve-waiting-entries reserve-waiting-entries--${view}${cards ? ' rsv-store-grid' : ''}`} aria-hidden="true">
        {Array.from({ length: count }, (_, index) => `waiting-${index}`).map(key => (
            <li key={key} className={cards ? 'reserve-waiting-card-entry' : 'reserve-waiting-entry'}>
                {cards
                    ? <Card className="reserve-waiting-card"><Card.Body><div className="reserve-waiting-card-body">{content}</div></Card.Body></Card>
                    : content}
            </li>
        ))}
    </ul>;
}

export function WaitingFiltersSkeleton({ business = false }: { business?: boolean }) {
    return <div className={`reserve-explore-filters${business ? ' reserve-waiting-filters' : ''}`} aria-hidden="true">
        <div className="reserve-waiting-view-toggle"><IconToolSkeleton /></div>
        {business
            ? <div className="reserve-waiting-filter-options">
                <IconToolSkeleton />
            </div>
            : <Bone width={72} height={14} />}
    </div>;
}

export function WaitingTabSkeleton({ view = 'list', intakeMode = 'BOTH', paused = false, showFilters = true }: TabProps) {
    return <LoadingStatus className="reserve-waiting-tab" aria-label="대기 명단을 불러오는 중" aria-busy="true">
        {showFilters && <WaitingFiltersSkeleton business />}
        <RefreshToolbarSkeleton search autoRefreshDomain="WAITING" />
        <ListingContent notice={<>
            <div className="reserve-waiting-summary" aria-hidden="true">
                <div className="reserve-waiting-board-info">
                    <div><h3><SkeletonText>대기 명단</SkeletonText></h3><div style={{ height: 20, marginTop: 4, display: 'flex', alignItems: 'center' }}><Bone width={204} height={13} /></div></div>
                    {['ONSITE', 'BOTH'].includes(intakeMode) && <IconToolSkeleton />}
                </div>
                <div className="reserve-waiting-actions">
                    <Button variant={paused ? 'primary' : 'outline'} size="sm" disabled><SkeletonText>{paused ? '접수 시작' : '접수 중지'}</SkeletonText></Button>
                    <Button variant="primary" size="sm" disabled><SkeletonText>대기 접수</SkeletonText></Button>
                </div>
            </div>
            <div className="reserve-waiting-form-help" aria-hidden="true" style={{ minHeight: 20, display: 'flex', alignItems: 'center' }}><Bone width="min(360px, 90%)" height={13} /></div>
        </>}><WaitingListSkeleton view={view} /></ListingContent>
    </LoadingStatus>;
}

export function MyWaitingSkeleton({ view = 'list' }: ViewProps) {
    return <LoadingStatus className="reserve-waiting-tab" aria-label="내 웨이팅을 불러오는 중" aria-busy="true">
        <ListingControlsSkeleton count={0} className="reserve-reservation-filters" />
        <RefreshToolbarSkeleton search autoRefreshDomain="WAITING" />
        <ListingContent notice={<p className="reserve-waiting-form-help"><SkeletonText>{MY_WAITING_HELP}</SkeletonText></p>}>
            <WaitingListSkeleton view={view} personal />
        </ListingContent>
    </LoadingStatus>;
}
