import PropTypes from 'prop-types';
import dayjs from 'dayjs';
import { Tag } from 'antd';
import { useRef } from 'react';
import ListFilter from '../../components/common/ListFilter';
import useListSelectionMotion from '../../hooks/useListSelectionMotion';
import { heights } from '../../styles/tokens';
import { useQuery } from '@tanstack/react-query';
import { useListSearchParams } from '../../hooks/useListQueryNormalization';
import RefreshButton from '../../components/common/RefreshButton';
import FormDatePicker from '../../components/common/FormDatePicker';
import DataState from '../../components/common/DataState';
import DataTable from '../../components/common/DataTable';
import SpaceReservationsSkeleton, {
    SpaceSummary, SpaceToolbar,
} from '../../components/store/SpaceReservationsSkeleton';
import { spaceColumns, spaceSort, spaceSortOptions, sortedSpaceSlots } from '../../components/store/spaceColumns';
import { isSpaceDate } from '../../utils/listQueryParams';
import { reservationKeys } from '../../hooks/queryKeys';
import reservationService from '../../services/reservationService';
import useAuthStore from '../../store/useAuthStore';
import { koreanSearchDate } from '../../utils/searchUnderstanding';

function slotColumns(dayBooking) {
    const render = {
        time: time => dayBooking ? '하루' : time,
        reservationCount: count => count + '건',
        guestCount: count => count + '명',
        remainingCapacity: (seats, slot) => {
            const label = seats == null ? '제한 없음' : seats + '석';
            return <Tag color={slot.available ? 'success' : 'default'}>{slot.available ? label : '마감'}</Tag>;
        },
    };
    return spaceColumns.map(column => ({ ...column, align: 'center', render: render[column.dataIndex] }));
}

export default function SpaceReservations({ store }) {
    const [params, setParams] = useListSearchParams();
    const selected = params.get('date');
    const date = isSpaceDate(selected) ? selected : koreanSearchDate();
    const memberId = useAuthStore(state => state.user?.id);
    const session = useAuthStore(state => state.sessionRevision);
    const { data: slots, error, isPending, isFetching, refetch } = useQuery({
        queryKey: reservationKeys.personalSpace(memberId, session, store.id, date),
        queryFn: ({ signal }) => reservationService.getPersonalSpace(store.id, date, signal),
        staleTime: 15_000,
        gcTime: 60_000,
        placeholderData: undefined,
        retry: false,
    });
    const sort = spaceSort(params);
    const rows = Array.isArray(slots) ? sortedSpaceSlots(slots, sort) : [];
    const tableRef = useRef(null);
    useListSelectionMotion(tableRef, {
        selection: sort, view: date, ids: rows.map(row => row.time), ready: !isPending && !error,
    });
    const change = (name, value) => setParams(current => {
        const next = new URLSearchParams(current);
        next.set(name, value);
        return next;
    }, { replace: true });
    const reload = () => refetch({ cancelRefetch: false });
    let content;
    if (error || (!isPending && !Array.isArray(slots))) {
        content = <DataState state="error" kind="reservation" subject="예약 현황" error={error}
            onRetry={reload} retrying={isFetching} />;
    } else if (isPending) {
        content = <SpaceReservationsSkeleton toolbar={false} />;
    } else {
        content = <>
            <SpaceSummary slots={slots} />
            {slots.length === 0
                ? <DataState state="empty" kind="reservation" title="선택한 날짜에 예약 시간대가 없어요." />
                : <div className="reserve-space-table" ref={tableRef}>
                    <DataTable dataSource={rows} rowKey="time" pagination={false}
                        columns={slotColumns(store.bookingType === 'DAY' && slots.length === 1)} />
                </div>}
        </>;
    }
    return <>
        <SpaceToolbar
            date={<FormDatePicker value={dayjs(date)} format="YYYY.MM.DD" style={{ height: heights.buttonMd }}
                onChange={value => change('date', value?.format('YYYY-MM-DD') || koreanSearchDate())}
                aria-label={'예약 날짜 ' + dayjs(date).format('YYYY.MM.DD')} highlightHolidays={false} />}
            sort={<ListFilter label="예약 현황 필터" selects={[
                { key: 'slotSort', ariaLabel: '예약 현황 정렬', value: sort, options: spaceSortOptions },
            ]} onApply={({ slotSort }) => change('slotSort', slotSort)} />}
            refresh={<RefreshButton label="예약 현황 새로고침" onReload={reload} loading={isFetching} />}
        />
        {content}
    </>;
}
SpaceReservations.propTypes = {
    store: PropTypes.shape({ id: PropTypes.number.isRequired, bookingType: PropTypes.string }).isRequired,
};
