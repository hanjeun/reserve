import { Typography } from 'antd';
import StoreListViewToggle from '../store/StoreListViewToggle';
import ListFilter from '../common/ListFilter';
import ListingControlsSkeleton from '../common/ListingControlsSkeleton';
import useInitialLoading from '../../hooks/useInitialLoading';

const { Text } = Typography;

type Option = { value: string; label: string };
type View = 'cards' | 'list';
type Criteria = Partial<Record<'status' | 'sort' | 'store', string>>;
type Props = {
    view: View; onViewChange: (view: View) => void; onApply: (changes: Criteria, values: Criteria & { status: string; sort: string }) => void;
    status: string; statusOptions: readonly Option[]; sort: string; sortOptions: readonly Option[];
    store?: string; storeOptions?: readonly Option[]; count?: number; disabled: boolean; initialLoading?: boolean;
    storeDisabled?: boolean; storeLoading?: boolean; sortLoading?: boolean;
    label?: string; statusAriaLabel?: string; sortAriaLabel?: string;
};

export default function ReservationListingToolbar({ view, onViewChange, onApply,
    status, statusOptions, sort, sortOptions, store, storeOptions,
    count, disabled, initialLoading = false, storeDisabled = false, storeLoading = false, sortLoading, label = '예약 목록 필터',
    statusAriaLabel = '예약 상태', sortAriaLabel = '예약 정렬' }: Props) {
    const firstLoading = useInitialLoading(initialLoading);
    const selects = [
        ...(storeOptions ? [{ key: 'store', ariaLabel: '가게 필터', value: store, options: storeOptions,
            disabled: storeDisabled, loading: storeLoading }] : []),
        { key: 'status', ariaLabel: statusAriaLabel, value: status, options: statusOptions },
        { key: 'sort', ariaLabel: sortAriaLabel, value: sort, options: sortOptions, loading: sortLoading },
    ];
    if (firstLoading) return <ListingControlsSkeleton count={count ?? 0} className="reserve-reservation-filters" filters={selects} />;
    return (
        <div className="reserve-explore-filters reserve-reservation-filters">
            <StoreListViewToggle view={view} onChange={onViewChange} disabled={disabled} />
            {!disabled && count != null && <Text className="reserve-explore-count" type="secondary">{count.toLocaleString('ko-KR')}건</Text>}
            <div className="reserve-explore-filter-controls">
                <ListFilter label={label} selects={selects} onApply={onApply} disabled={disabled} />
            </div>
        </div>
    );
}
