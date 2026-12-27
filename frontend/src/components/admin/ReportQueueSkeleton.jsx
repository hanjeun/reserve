import PropTypes from 'prop-types';
import Bone from '../common/Bone';
import IconToolSkeleton from '../common/IconToolSkeleton';
import FilterToolbarSkeleton from '../common/FilterToolbarSkeleton';
import AdminTableSkeleton from '../common/AdminTableSkeleton';
import ManagementListToolbar from '../common/ManagementListToolbar';
import { FeedReportsSkeleton } from '../feed/FeedSkeleton';
import { SegmentedControlSkeleton } from '../layout/routeSkeletonParts';
import { REPORT_QUEUE_TYPES } from '../report/serviceReportLabels';
import { reportMode } from './managementReviewQuery';

function QueueBody({ type, mode }) {
    if (type === 'FEED') return <FeedReportsSkeleton mode={reportMode(mode)} />;
    if (type === 'CHAT') return <>
        <ManagementListToolbar leading={<span className="reserve-management-count"><Bone width={48} height={16} /></span>}
            trailing={<><IconToolSkeleton /><IconToolSkeleton /></>} />
        <AdminTableSkeleton headers={['신고', '가게', '신고자', '사유', '대상', '설명', '상태', '접수 시각', '처리']}
            cols={[78, 160, 90, 120, 110, 260, 100, 180, 260]} actionBtns={3} rows={4} />
    </>;
    return <>
        <FilterToolbarSkeleton selects={[{ key: 'queueStatus' }]} />
        <AdminTableSkeleton headers={['유형', '가게', '대상', '사유', '접수 시각', '상태', '담당자 번호', '관리']}
            cols={[116, 144, 90, 166, 160, 104, 105, 90]} actionBtns={1} />
    </>;
}
QueueBody.propTypes = { type: PropTypes.string, mode: PropTypes.string };

export default function ReportQueueSkeleton({ params, bodyOnly = false }) {
    const type = REPORT_QUEUE_TYPES.find(item => item.value === params.get('queueType'))?.value ?? 'ALL';
    return <>
        {!bodyOnly && <div className="reserve-report-types"><SegmentedControlSkeleton options={REPORT_QUEUE_TYPES} value={type} /></div>}
        <QueueBody type={type} mode={params.get('reportMode')} />
    </>;
}
ReportQueueSkeleton.propTypes = { params: PropTypes.instanceOf(URLSearchParams).isRequired, bodyOnly: PropTypes.bool };
