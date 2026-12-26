import { useId } from 'react';
import { FormSelect } from '../common';
import useChatPreferences, {
    CHAT_BACKGROUND_OPTIONS, CHAT_COLOR_OPTIONS, CHAT_FONT_OPTIONS, useChatBackground, useChatFont,
} from '../../hooks/useChatPreferences';

const colorOptions = (options: readonly { value: string; label: string; background: string }[]) => options.map(option => ({ value: option.value, label: <span className="reserve-chat-color-option">
    <span aria-hidden="true" style={{ background: option.background }} />{option.label}
</span> }));
const bubbleOptions = colorOptions(CHAT_COLOR_OPTIONS);
const backgroundOptions = colorOptions(CHAT_BACKGROUND_OPTIONS);

export default function ChatPreferences() {
    const id = useId();
    const backgroundId = useId();
    const fontId = useId();
    const { color, setColor } = useChatPreferences();
    const { background, setBackground } = useChatBackground();
    const { size, setSize } = useChatFont();
    return <div className="reserve-chat-setting-grid">
        <div className="reserve-chat-preferences">
            <label id={id} htmlFor={`${id}-select`}>내 말풍선 색</label>
            <FormSelect id={`${id}-select`} aria-labelledby={id} value={color} onChange={setColor} options={bubbleOptions} />
        </div>
        <div className="reserve-chat-preferences">
            <label id={backgroundId} htmlFor={`${backgroundId}-select`}>대화 배경색</label>
            <FormSelect id={`${backgroundId}-select`} aria-labelledby={backgroundId} value={background}
                onChange={setBackground} options={backgroundOptions} />
        </div>
        <div className="reserve-chat-preferences">
            <label id={fontId} htmlFor={`${fontId}-select`}>글자 크기</label>
            <FormSelect id={`${fontId}-select`} aria-labelledby={fontId} value={size} onChange={setSize} options={CHAT_FONT_OPTIONS} />
        </div>
    </div>;
}
