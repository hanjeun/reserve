import PropTypes from 'prop-types';
import Bone from '../common/Bone';
import LoadingStatus from '../common/LoadingStatus';

export default function AssistantReservationSkeleton({ label, compact = false }: { label: string; compact?: boolean }) {
    return <LoadingStatus aria-label={label} aria-busy="true">
        <div className="reserve-messenger-ai-booking" aria-hidden="true">
            {!compact && <Bone width="48%" height={16} pageLoading={false} />}
            <Bone width="80%" height={14} pageLoading={false} />
            <Bone width="64%" height={14} pageLoading={false} />
        </div>
    </LoadingStatus>;
}

AssistantReservationSkeleton.propTypes = { label: PropTypes.string.isRequired, compact: PropTypes.bool };
