import { EnvironmentOutlined } from '../common/icons';
import ListFilter from '../common/ListFilter';
import Tooltip from '../common/Tooltip';
import ListingCount from '../common/ListingCount';
import StoreListViewToggle from '../store/StoreListViewToggle';
import { formatRegionLabel } from '../../constants/regions';
import { WAITING_STORE_STATUSES, WAITING_STORE_SORTS } from './waitingDirectoryFilters';

type View = 'cards' | 'list';
type Filters = { status: typeof WAITING_STORE_STATUSES[number]['value']; sort: string };
type Props = Filters & {
    view: View; onViewChange: (view: View) => void; count?: number | null; region?: string;
    regionOpen: boolean; onRegionOpen: () => void; onApply: (changes: Partial<Filters>, values: Filters) => void;
    disabled?: boolean; sortLoading?: boolean;
};

export default function WaitingStoreToolbar({ view, onViewChange, count, region, regionOpen, onRegionOpen,
    status, sort, onApply, disabled, sortLoading }: Props) {
    const regionLabel = region ? formatRegionLabel(region) : '전체 지역';
    return <div className="reserve-explore-filters" aria-label="웨이팅 가게 보기">
        <StoreListViewToggle view={view} onChange={onViewChange} disabled={disabled} />
        <ListingCount>{count == null ? '목록 확인 필요' : `${count.toLocaleString('ko-KR')}개 가게`}</ListingCount>
        <div className="reserve-explore-filter-controls">
            <Tooltip title={`지역 필터, ${regionLabel}`} disabled={regionOpen}><button type="button" className={`reserve-explore-region-trigger${region ? ' is-active' : ''}`}
                aria-haspopup="dialog" aria-expanded={regionOpen} aria-label={`지역 필터, ${regionLabel}`}
                onClick={onRegionOpen} disabled={disabled}>
                <EnvironmentOutlined aria-hidden="true" />
            </button></Tooltip>
            <ListFilter label="웨이팅 가게 필터" disabled={disabled} onApply={onApply} selects={[
                { key: 'status', ariaLabel: '웨이팅 접수 상태', value: status, options: WAITING_STORE_STATUSES },
                { key: 'sort', ariaLabel: '가게 정렬', value: sort, options: WAITING_STORE_SORTS, loading: sortLoading },
            ]} />
        </div>
    </div>;
}
