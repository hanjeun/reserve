import PropTypes from 'prop-types';
import Button from '../common/Button';
import PrerequisiteButton from '../common/PrerequisiteButton';

export default function LoginMethodFormActions({ submitLabel, submitText = submitLabel, busy = false, unavailableReason = '', onCancel, disabled = false }) {
    return <div className="reserve-login-actions">
        {onCancel && <Button variant="secondary" size="md" htmlType="button" disabled={busy || disabled} onClick={onCancel}>닫기</Button>}
        <PrerequisiteButton variant="primary" size={onCancel ? 'md' : 'sm'} htmlType="submit" aria-label={submitLabel}
            disabled={disabled} loading={busy} unavailableReason={unavailableReason}>{submitText}</PrerequisiteButton>
    </div>;
}
LoginMethodFormActions.propTypes = { submitLabel: PropTypes.string.isRequired, submitText: PropTypes.string, busy: PropTypes.bool,
    unavailableReason: PropTypes.string, onCancel: PropTypes.func, disabled: PropTypes.bool };
