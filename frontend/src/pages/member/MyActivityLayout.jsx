import PropTypes from 'prop-types';
import PageContainer from '../../components/common/PageContainer';
import { PageTitle } from '../../components/common/PageTypography';
import SegmentedControl from '../../components/common/SegmentedControl';
import { SegmentedControlSkeleton } from '../../components/layout/routeSkeletonParts';
import { MY_ACTIVITY_TABS } from '../../constants/myActivity';

export default function MyActivityLayout({ tab, onChange, loading = false, children }) {
    return <PageContainer size="md" paddingTop="40px" className="reserve-my-activity">
        <div className="reserve-feed-content">
            <div className="reserve-listing-heading"><PageTitle level={1} loading={loading}>내 활동</PageTitle></div>
            <div style={{ marginBottom: 20 }}>
                {loading ? <SegmentedControlSkeleton options={MY_ACTIVITY_TABS} value={tab} />
                    : <SegmentedControl block={false} options={MY_ACTIVITY_TABS} value={tab} onChange={onChange} aria-label="내 활동 종류" />}
            </div>
            {children}
        </div>
    </PageContainer>;
}
MyActivityLayout.propTypes = { tab: PropTypes.string.isRequired, onChange: PropTypes.func, loading: PropTypes.bool, children: PropTypes.node };
