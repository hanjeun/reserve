import { useEffect, useState } from 'react';
import PropTypes from 'prop-types';
import Button from '../common/Button';
import useSeasonEffectPreference from '../common/seasonal-preview/useSeasonEffectPreference';
import useChatPreferences, { CHAT_COLOR_OPTIONS } from '../../hooks/useChatPreferences';
import useTheme from '../../hooks/useTheme';

const bubbleLabels = Object.fromEntries(CHAT_COLOR_OPTIONS.map(option => [option.value, option.label]));
const labels = {
    theme: { dark: '다크', light: '라이트', system: '시스템' },
    surface: { standard: '기본', glass: '리퀴드 글래스' },
    season: { on: '켜짐', off: '꺼짐' },
    bubble: bubbleLabels,
};

export default function AssistantPreferenceControls({ controls, prompt, resolve }) {
    const { theme, setTheme, surface, setSurface } = useTheme();
    const [season, setSeason] = useSeasonEffectPreference();
    const { color, setColor } = useChatPreferences();
    const { setting, value, kind, expiresAt } = controls;
    const [expired, setExpired] = useState(() => kind === 'change' && expiresAt <= Date.now());
    useEffect(() => {
        if (kind !== 'change' || expired) return undefined;
        const timer = window.setTimeout(() => setExpired(true), Math.max(0, expiresAt - Date.now()));
        return () => window.clearTimeout(timer);
    }, [kind, expiresAt, expired]);

    const fields = {
        theme: { label: '모양', current: theme, apply: setTheme },
        surface: { label: '표면 스타일', current: surface, apply: setSurface },
        season: { label: '계절 효과', current: season ? 'on' : 'off', apply: next => setSeason(next === 'on') },
        bubble: { label: '내 말풍선 색', current: color, apply: setColor },
    };
    if (kind === 'read') {
        return <ul className="reserve-messenger-ai-reservations">
            {Object.entries(fields).filter(([key]) => setting === 'all' || setting === key)
                .map(([key, field]) => <li key={key}>{field.label} · {labels[key][field.current]}</li>)}
        </ul>;
    }
    if (expired) return <p role="status">변경 요청이 만료됐어요. 다시 요청해주세요.</p>;
    if (kind !== 'change' || !Object.hasOwn(fields, setting) || !Object.hasOwn(labels[setting], value)) return null;
    const { label, current, apply } = fields[setting];
    const target = labels[setting][value];
    if (current === value) return <p>{label} 설정은 이미 {target} 상태예요.</p>;
    return <div className="reserve-messenger-ai-booking">
        <p>{prompt}</p>
        <p>{label} · {labels[setting][current]} → {target}</p>
        <div className="reserve-messenger-ai-preference-actions">
            <Button size="sm" variant="primary" onClick={() => resolve(`설정을 변경했어요. ${label} · ${target}`, () => apply(value))}>적용하기</Button>
            <Button size="sm" variant="ghost-sm" onClick={() => resolve('설정을 그대로 뒀어요.')}>취소</Button>
        </div>
    </div>;
}

AssistantPreferenceControls.propTypes = { controls: PropTypes.object.isRequired, prompt: PropTypes.string.isRequired, resolve: PropTypes.func };
