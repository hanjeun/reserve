import PropTypes from 'prop-types';
import Button from '../common/Button';

export default function AssistantWatchStop({ disabled, onStop }: { disabled: boolean; onStop: () => void }) {
    return <Button variant="ghost-sm" size="sm" className="reserve-messenger-ai-watch-stop"
        disabled={disabled} onClick={onStop}>자동 신청 중지</Button>;
}
AssistantWatchStop.propTypes = { disabled: PropTypes.bool.isRequired, onStop: PropTypes.func.isRequired };
