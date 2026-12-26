import { useId } from 'react';
import PropTypes from 'prop-types';
import Tooltip from './Tooltip';
import { Link } from 'react-router-dom';
import useMessage from '../../hooks/useMessage';
import { SpinIndicator } from './Loading';

/**
 * 44px 터치 영역 안에 20px 아이콘·32px 면을 표시한다. 모양은 명시한 역할로 정한다.
 * @param {{label: string, icon: import('react').ReactNode, onClick?: import('react').MouseEventHandler<HTMLButtonElement|HTMLAnchorElement>,
 * to?: string, unavailableReason?: string, active?: boolean, pressed?: boolean, expanded?: boolean, controls?: string,
 * disabled?: boolean, loading?: boolean, busy?: boolean, description?: string, htmlType?: 'button'|'submit',
 * kind?: 'tool'|'navigation', tooltip?: boolean}} props
 */
export default function IconTool({ label, icon, onClick, to, unavailableReason = '', active = false, pressed, expanded, controls, disabled = false, loading = false, busy = false, description, htmlType = 'button', kind = 'tool', tooltip = kind !== 'navigation' }) {
    const descriptionId = useId();
    const { message } = useMessage();
    const blocked = disabled || loading;
    const props = { className: `reserve-icon-tool${active ? ' is-active' : ''}`, 'aria-label': label, 'data-icon-kind': kind,
        'aria-haspopup': expanded === undefined || controls ? undefined : 'dialog', 'aria-expanded': expanded, 'aria-controls': controls, 'aria-pressed': pressed,
        'aria-busy': loading || busy || undefined, 'aria-description': description, 'aria-disabled': blocked || Boolean(unavailableReason) || undefined,
        'aria-describedby': unavailableReason ? descriptionId : undefined };
    const click = event => {
        if (blocked || unavailableReason) {
            event.preventDefault();
            if (!blocked && unavailableReason) message.info(unavailableReason);
            return;
        }
        onClick?.(event);
    };
    const glyph = loading ? <span className="reserve-icon-tool-loading" aria-hidden="true"><SpinIndicator /></span> : icon;
    return <Tooltip title={unavailableReason || label} disabled={expanded === true || !tooltip && !unavailableReason}>
        <span className="reserve-icon-tool-wrapper">
            {to && !blocked ? <Link {...props} to={to} onClick={click}>{glyph}</Link> : <button {...props} type={htmlType}
                disabled={blocked} onClick={click}>{glyph}</button>}
            {unavailableReason && <span id={descriptionId} className="reserve-discovery-visually-hidden">{unavailableReason}</span>}
        </span>
    </Tooltip>;
}
IconTool.propTypes = { label: PropTypes.string.isRequired, icon: PropTypes.node.isRequired,
    onClick: PropTypes.func, to: PropTypes.string, unavailableReason: PropTypes.string, active: PropTypes.bool, pressed: PropTypes.bool, expanded: PropTypes.bool, controls: PropTypes.string,
    disabled: PropTypes.bool, loading: PropTypes.bool, busy: PropTypes.bool, description: PropTypes.string,
    htmlType: PropTypes.oneOf(['button', 'submit']), kind: PropTypes.oneOf(['navigation', 'tool']), tooltip: PropTypes.bool };
