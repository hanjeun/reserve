import PropTypes from 'prop-types';
import { Switch } from 'antd';
import useTheme from '../../hooks/useTheme';
import { useGlassPreview } from './glassPreviewContext';

function InstantGlassSwitch({ control: Control, size, checked, disabled, onChange, 'aria-label': label }) {
    const { resolvedTheme, accentColors } = useTheme();
    return <div className="reserve-glass-beta-control reserve-glass-beta-switch">
        <Control size={size === 'small' ? 'sm' : 'md'} label={label} theme={resolvedTheme}
            color={accentColors.main} checked={checked} disabled={disabled} onChange={onChange} />
    </div>;
}
InstantGlassSwitch.propTypes = {
    control: PropTypes.elementType.isRequired,
    size: PropTypes.string,
    checked: PropTypes.bool,
    disabled: PropTypes.bool,
    onChange: PropTypes.func,
    'aria-label': PropTypes.string.isRequired,
};

export default function PreferenceSwitch({ instant = false, className = '', ...props }) {
    const GlassSwitch = useGlassPreview()?.Switch;
    // 원본은 내부 값을 먼저 바꾸므로 저장 응답이나 폼이 값을 결정할 때는 제어 입력을 유지한다.
    if (import.meta.env.VITE_RESERVE_GLASS_PREVIEW && instant && GlassSwitch) {
        return <InstantGlassSwitch control={GlassSwitch} {...props} />;
    }
    return <Switch {...props} className={className ? `reserve-preference-switch ${className}` : 'reserve-preference-switch'} />;
}
PreferenceSwitch.propTypes = { instant: PropTypes.bool, className: PropTypes.string };
