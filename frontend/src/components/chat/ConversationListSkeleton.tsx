import PropTypes from 'prop-types';
import LoadingStatus from '../common/LoadingStatus';
import Bone from '../common/Bone';

export default function ConversationListSkeleton({ label = '대화 목록을 불러오는 중', withTime = true }: { label?: string; withTime?: boolean }) {
    return (
        <LoadingStatus aria-label={label} aria-busy="true">
            {[1, 2, 3].map(key => (
                <div className="reserve-messenger-row reserve-messenger-skeleton-row"
                    key={key} aria-hidden="true">
                    <Bone width={42} height={42} borderRadius="50%" />
                    <div className="reserve-messenger-row-copy">
                        <div className="reserve-messenger-row-line">
                            <Bone width="60%" />
                            {withTime && <Bone width={28} height={11} />}
                        </div>
                        <div className="reserve-messenger-row-preview"><Bone width="86%" height={12} /></div>
                    </div>
                </div>
            ))}
        </LoadingStatus>
    );
}
ConversationListSkeleton.propTypes = { label: PropTypes.string, withTime: PropTypes.bool };
