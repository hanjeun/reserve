import PropTypes from 'prop-types';
import { CalendarOutlined, TeamOutlined } from '../common/icons';
import Bone from '../common/Bone';
import AdminTableSkeleton from '../common/AdminTableSkeleton';
import IconToolSkeleton from '../common/IconToolSkeleton';
import StatCard from '../common/StatCard';
import LoadingStatus from '../common/LoadingStatus';
import ManagementListToolbar from '../common/ManagementListToolbar';
import { FilterMenuSkeleton } from '../common/FilterToolbarSkeleton';
import { field, heights } from '../../styles/tokens';
import { spaceColumns, spaceSortOptions } from './spaceColumns';

const slotHeaders = spaceColumns.map(column => column.title);
const slotWidths = spaceColumns.map(column => column.width);

export function SpaceToolbar({ date, sort, refresh }) {
    return <div className="reserve-space-toolbar">
        <ManagementListToolbar leading={<div className="reserve-space-date">{date}</div>}
            trailing={sort} refresh={refresh} />
    </div>;
}
SpaceToolbar.propTypes = {
    date: PropTypes.node.isRequired, sort: PropTypes.node.isRequired, refresh: PropTypes.node.isRequired,
};

export function SpaceSummary({ slots }) {
    return <div className="reserve-space-summary">
        <StatCard className="reserve-card" icon={<CalendarOutlined />} label="예약 건수" loading={!slots}
            value={slots?.reduce((total, slot) => total + slot.reservationCount, 0).toLocaleString('ko-KR')} suffix="건" />
        <StatCard className="reserve-card" icon={<TeamOutlined />} label="예약 인원" loading={!slots}
            value={slots?.reduce((total, slot) => total + slot.guestCount, 0).toLocaleString('ko-KR')} suffix="명" />
    </div>;
}
SpaceSummary.propTypes = { slots: PropTypes.arrayOf(PropTypes.object) };

export default function SpaceReservationsSkeleton({ toolbar = true, sort = 'time' }) {
    return <LoadingStatus aria-label="예약 현황을 불러오는 중" aria-busy="true">
        <div aria-hidden="true">
            {toolbar && <SpaceToolbar
                date={<Bone height={heights.buttonMd} borderRadius={field.radius} />}
                sort={<FilterMenuSkeleton select={{ value: sort, options: spaceSortOptions }} />}
                refresh={<IconToolSkeleton />} />}
            <SpaceSummary />
            <AdminTableSkeleton centered rows={5} cols={slotWidths} headers={slotHeaders} />
        </div>
    </LoadingStatus>;
}
SpaceReservationsSkeleton.propTypes = { toolbar: PropTypes.bool, sort: PropTypes.string };
