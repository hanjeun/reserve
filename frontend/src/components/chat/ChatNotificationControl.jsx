import PropTypes from 'prop-types';
import { BellOffOutlined, BellOutlined } from '../common/icons';
import { Button } from '../common';
import IconTool from '../common/IconTool';
import AnimatedContent from '../common/AnimatedContent';

const NOTES = {
    denied: '브라우저에서 알림을 차단했어요.',
    unsupported: '이 브라우저에서 알림을 지원하지 않아요.',
    insecure: '보안 연결에서만 알림을 사용할 수 있어요.',
    error: '알림을 켜지 못했어요.',
};

export default function ChatNotificationControl({ state, onEnable, onDisable, iconOnly = false, scope = 'PC 알림', disabled = false }) {
    const unavailable = ['denied', 'unsupported', 'insecure', 'disposed'].includes(state.status);
    const requesting = state.status === 'requesting';
    const toggleLabel = requesting ? '권한 확인 중' : `${scope} ${state.enabled ? '끄기' : '켜기'}`;
    const icon = state.enabled ? <BellOutlined aria-hidden="true" /> : <BellOffOutlined aria-hidden="true" />;
    const onToggle = state.enabled ? onDisable : onEnable;
    const note = NOTES[state.status] ?? (state.enabled ? '열어둔 대화의 새 메시지만 알려요.' : '');
    if (iconOnly) return <IconTool label={toggleLabel} icon={icon} onClick={onToggle}
        active={state.enabled} disabled={disabled || unavailable} loading={requesting} unavailableReason={unavailable ? NOTES[state.status] : undefined} />;
    return (
        <section className="reserve-messenger-notification-control" aria-label="PC 세션 알림">
            <Button
                variant="ghost-sm"
                size="sm"
                icon={icon}
                aria-pressed={state.enabled}
                disabled={disabled || unavailable || requesting}
                onClick={onToggle}
            >{toggleLabel}</Button>
            <AnimatedContent as="p" motionKey={note} ready={Boolean(note)} hidden={!note} role="status">{note}</AnimatedContent>
        </section>
    );
}

ChatNotificationControl.propTypes = {
    state: PropTypes.shape({ status: PropTypes.string.isRequired, enabled: PropTypes.bool.isRequired }).isRequired,
    onEnable: PropTypes.func.isRequired,
    onDisable: PropTypes.func.isRequired,
    iconOnly: PropTypes.bool,
    scope: PropTypes.string,
    disabled: PropTypes.bool,
};
