import { useEffect, useState } from 'react';
import PropTypes from 'prop-types';
import Button from '../common/Button';
import useSeasonEffectPreference from '../common/seasonal-preview/useSeasonEffectPreference';
import useChatPreferences, {
    CHAT_BACKGROUND_OPTIONS, CHAT_COLOR_OPTIONS, CHAT_FONT_OPTIONS, useChatBackground, useChatFlag, useChatFont,
} from '../../hooks/useChatPreferences';
import useTheme from '../../hooks/useTheme';

const optionLabels = options => Object.fromEntries(options.map(({ value, label }) => [value, label]));
const toggleLabels = { on: '켜짐', off: '꺼짐' };
const labels = {
    theme: { dark: '다크', light: '라이트', system: '시스템' },
    surface: { standard: '기본', glass: '리퀴드 글래스' },
    season: toggleLabels,
    bubble: optionLabels(CHAT_COLOR_OPTIONS),
    background: optionLabels(CHAT_BACKGROUND_OPTIONS),
    font: optionLabels(CHAT_FONT_OPTIONS),
    preview: toggleLabels,
};

export default function AssistantPreferenceControls({ controls, prompt, resolve, allowNext, preapproved }) {
    const { theme, setTheme, surface, setSurface } = useTheme();
    const [season, setSeason] = useSeasonEffectPreference();
    const { color, setColor } = useChatPreferences();
    const { background, setBackground } = useChatBackground();
    const { size, setSize } = useChatFont();
    const [preview, setPreview] = useChatFlag('preview');
    const { setting, value, kind, expiresAt } = controls;
    const [expired, setExpired] = useState(() => kind === 'change' && expiresAt <= Date.now());
    useEffect(() => {
        if (kind !== 'change' || expired) return undefined;
        const timer = window.setTimeout(() => setExpired(true), Math.max(0, expiresAt - Date.now()));
        return () => window.clearTimeout(timer);
    }, [kind, expiresAt, expired]);

    const chatFields = {
        bubble: { label: '내 말풍선 색', current: color, apply: setColor },
        background: { label: '대화 배경색', current: background, apply: setBackground },
        font: { label: '대화 글자 크기', current: size, apply: setSize },
        preview: { label: '메시지 미리보기', current: preview ? 'on' : 'off', apply: next => setPreview(next === 'on') },
    };
    const fields = {
        theme: { label: '모양', current: theme, apply: setTheme },
        surface: { label: '표면 스타일', current: surface, apply: setSurface },
        season: { label: '계절 효과', current: season ? 'on' : 'off', apply: next => setSeason(next === 'on') },
        ...chatFields,
    };
    const field = Object.hasOwn(fields, setting) ? fields[setting] : null;
    const allowed = field && typeof value === 'string' && Object.hasOwn(labels[setting], value);
    useEffect(() => {
        if (preapproved && !expired && allowed && kind === 'change' && setting !== 'preview' && field.current !== value) {
            resolve?.(`${field.label} · ${labels[setting][value]}로 변경했어요. 한 번 허용한 설정을 적용했어요.`,
                () => field.apply(value), 'use');
        }
    }, [allowed, expired, field, kind, preapproved, resolve, setting, value]);
    if (kind === 'read') {
        return <ul className="reserve-messenger-ai-reservations">
            {Object.entries(fields).filter(([key]) => setting === 'all' || setting === key
                || (setting === 'chat' && Object.hasOwn(chatFields, key)))
                .map(([key, field]) => <li key={key}>{field.label} · {labels[key][field.current]}</li>)}
        </ul>;
    }
    if (expired) return <p role="status">변경 요청이 만료됐어요. 다시 요청해주세요.</p>;
    if (kind !== 'change' || typeof setting !== 'string' || typeof value !== 'string'
        || !Object.hasOwn(fields, setting) || !Object.hasOwn(labels[setting], value)) return null;
    const { label, current, apply } = fields[setting];
    const target = labels[setting][value];
    if (current === value) return <p>{label} 설정은 이미 {target} 상태예요.</p>;
    return <div className="reserve-messenger-ai-booking">
        <p>{prompt}</p>
        <p>{label} · {labels[setting][current]} → {target}</p>
        {setting === 'preview' && <p>대화 목록에서만 최근 메시지를 표시하거나 숨겨요. PC 알림 문구는 그대로예요.</p>}
        <div className="reserve-messenger-ai-preference-actions">
            <Button size="sm" variant="primary" onClick={() => resolve(`설정을 변경했어요. ${label} · ${target}`, () => apply(value))}>적용하기</Button>
            <Button size="sm" variant="ghost-sm" onClick={() => resolve('설정을 그대로 뒀어요.')}>취소</Button>
        </div>
        {allowNext && setting !== 'preview' && <Button size="sm" variant="ghost-sm"
            onClick={() => resolve(`${label} · ${target} 설정을 적용했어요. 10분 안에 같은 항목을 한 번 더 바꿀 수 있어요.`,
                () => apply(value), 'allow-next')}>적용하고 10분간 같은 항목 한 번 더 허용</Button>}
    </div>;
}

AssistantPreferenceControls.propTypes = { controls: PropTypes.object.isRequired, prompt: PropTypes.string.isRequired,
    resolve: PropTypes.func, allowNext: PropTypes.bool, preapproved: PropTypes.bool };
