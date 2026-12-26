import type { ReactNode } from 'react';
import { CalendarOutlined, TeamOutlined } from '../common/icons';
import Bone from '../common/Bone';
import AdminTableSkeleton from '../common/AdminTableSkeleton';
import IconToolSkeleton from '../common/IconToolSkeleton';
import StatCard from '../common/StatCard';
import LoadingStatus from '../common/LoadingStatus';
import ManagementListToolbar from '../common/ManagementListToolbar';
import { field, heights } from '../../styles/tokens';
import { spaceColumns } from './spaceColumns';

const slotHeaders = spaceColumns.map(column => column.title);
const slotWidths = spaceColumns.map(column => column.width);

type SpaceToolbarProps = { date: ReactNode; sort: ReactNode; refresh: ReactNode };
type SlotTotals = { reservationCount: number; guestCount: number };

export function SpaceToolbar({ date, sort, refresh }: SpaceToolbarProps) {
    return <div className="reserve-space-toolbar">
        <ManagementListToolbar leading={<div className="reserve-space-date">{date}</div>}
            trailing={sort} refresh={refresh} />
    </div>;
}

export function SpaceSummary({ slots }: { slots?: readonly SlotTotals[] | null }) {
    return <div className="reserve-space-summary">
        <StatCard className="reserve-card" icon={<CalendarOutlined />} label="예약 건수" loading={!slots}
            value={slots?.reduce((total, slot) => total + slot.reservationCount, 0).toLocaleString('ko-KR')} suffix="건" />
        <StatCard className="reserve-card" icon={<TeamOutlined />} label="예약 인원" loading={!slots}
            value={slots?.reduce((total, slot) => total + slot.guestCount, 0).toLocaleString('ko-KR')} suffix="명" />
    </div>;
}

export default function SpaceReservationsSkeleton({ toolbar = true }: { toolbar?: boolean }) {
    return <LoadingStatus aria-label="예약 현황을 불러오는 중" aria-busy="true">
        <div aria-hidden="true">
            {toolbar && <SpaceToolbar
                date={<Bone height={heights.buttonMd} borderRadius={field.radius} />}
                sort={<IconToolSkeleton />}
                refresh={<IconToolSkeleton />} />}
            <SpaceSummary />
            <AdminTableSkeleton centered rows={5} cols={slotWidths} headers={slotHeaders} />
        </div>
    </LoadingStatus>;
}
