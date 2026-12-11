import { useCallback, useId, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import { Popover } from 'antd';
import { ArrowRightOutlined, ReloadOutlined, SmileOutlined, StopOutlined } from '../common/icons';
import { SpinIndicator } from '../common/Loading';
import DataState from '../common/DataState';
import ChatImagePicker from './ChatImagePicker';
import { filesFromTransfer } from '../../utils/chatAttachments';

const usesTouchInput = () => globalThis.matchMedia?.('(pointer: coarse)').matches === true;

const EMOJI = [
    ['😀', '웃음 smile happy'], ['😊', '미소 smile'], ['😂', '웃음 눈물 laugh'], ['🥰', '사랑 love'],
    ['😍', '하트 사랑 heart love'], ['😎', '멋짐 cool'], ['🤔', '생각 thinking'], ['😅', '땀 sweat'],
    ['😭', '슬픔 눈물 cry'], ['😢', '슬픔 sad'], ['😮', '놀람 surprise'], ['😴', '잠 sleep'],
    ['👍', '좋아요 thumb up'], ['👎', '싫어요 thumb down'], ['👏', '박수 clap'], ['🙏', '감사 부탁 thanks'],
    ['👋', '인사 wave'], ['🙌', '만세 hooray'], ['👌', '확인 ok'], ['💪', '응원 힘 strength'],
    ['❤️', '하트 사랑 heart love'], ['💙', '파란 하트 blue heart'], ['✨', '반짝 sparkle'], ['🎉', '축하 party'],
    ['✅', '확인 완료 check'], ['☕', '커피 coffee'], ['🍀', '행운 clover'], ['🌸', '꽃 flower'],
];

function ComposerSurface({ value, above, attachment, editor, actions, onPaste }) {
    const shell = useRef(null);
    const layout = useRef(null);
    const left = useRef(null);
    const right = useRef(null);
    const probe = useRef(null);
    const hasAbove = Boolean(above);
    const measurementText = value + '\u200b';

    const resize = useCallback(() => {
        const surface = shell.current;
        const grid = layout.current;
        const measure = probe.current;
        if (!surface || !grid || !measure) return;
        const style = getComputedStyle(grid);
        const spacing = (Number.parseFloat(style.paddingLeft) || 0) + (Number.parseFloat(style.paddingRight) || 0)
            + 2 * (Number.parseFloat(style.columnGap) || 0);
        const compactWidth = grid.clientWidth - left.current.offsetWidth - right.current.offsetWidth - spacing;
        const lineHeight = Number.parseFloat(style.lineHeight) || 24;
        // 펼친 뒤의 입력 폭이 한 줄로 돌아와도 다시 접히지 않도록 한 줄일 때의 폭에서 잰다.
        measure.style.width = `${Math.max(1, compactWidth)}px`;
        surface.toggleAttribute('data-expanded', surface.hasAttribute('data-has-above')
            || measure.textContent.includes('\n') || (compactWidth > 0 && measure.offsetHeight > lineHeight + 1));
        if (grid.offsetHeight > 0) {
            const border = surface.offsetHeight - surface.clientHeight;
            surface.style.setProperty('--reserve-chat-compose-height', `${grid.offsetHeight + border}px`);
        }
    }, []);

    useLayoutEffect(resize, [resize, value, hasAbove]);
    useLayoutEffect(() => {
        if (typeof ResizeObserver !== 'function') {
            window.addEventListener('resize', resize);
            return () => window.removeEventListener('resize', resize);
        }
        const observer = new ResizeObserver(resize);
        for (const node of [layout.current, left.current, right.current, probe.current]) observer.observe(node);
        return () => observer.disconnect();
    }, [resize]);

    return <div ref={shell} className="reserve-chat-composer reserve-messenger-composer reserve-chat-composer--compact"
        data-has-above={hasAbove || undefined} onPaste={onPaste}>
        <div className="reserve-chat-compose-layout" ref={layout}>
            {above && <div className="reserve-chat-compose-above">{above}</div>}
            <div className="reserve-chat-compose-entry">
                <span aria-hidden="true" className="reserve-chat-compose-size sentry-block">{measurementText}</span>
                {editor}
            </div>
            <div ref={left} className="reserve-chat-compose-start">{attachment}</div>
            <div ref={right} className="reserve-chat-compose-end">{actions}</div>
            <span ref={probe} aria-hidden="true" className="reserve-chat-compose-probe sentry-block">{measurementText}</span>
        </div>
    </div>;
}

ComposerSurface.propTypes = {
    value: PropTypes.string.isRequired, editor: PropTypes.node.isRequired, actions: PropTypes.node.isRequired,
    above: PropTypes.node, attachment: PropTypes.node, onPaste: PropTypes.func,
};

/** 고객·사업자·관리자 입력의 IME/길이/도구/전송 규칙을 한 관문에 둔다. */
export default function ChatComposer({ value, onChange, onSend, sending = false, disabled = false,
    file, onFileChange, imageEnabled = false, imageLoading = false, onCancel, cancelText, onRestart,
    imageError, imageRetrying = false, onImageRetry,
    files, onFilesChange, onRemoveFile, onMovePhoto, onStageFiles, allowDocuments, draftScope,
    maxLength = 2000, placeholder = '메시지를 입력하세요', inputLabel = '메시지 입력', sendText = '보내기',
    inputRef, attachmentControl, attachments, attachmentError, modeControl, hasAttachments = Boolean(files?.length || file) }) {
    const input = useRef(null);
    useImperativeHandle(inputRef, () => input.current, []);
    const trigger = useRef(null);
    const searchInput = useRef(null);
    const id = useId();
    const [emojiOpen, setEmojiOpen] = useState(false);
    const [query, setQuery] = useState('');
    const blocked = disabled || sending;
    const emojis = EMOJI.filter(([emoji, keywords]) => `${emoji} ${keywords}`.includes(query.trim().toLowerCase()));
    const selectEmoji = emoji => {
        const start = input.current?.selectionStart ?? value.length;
        const end = input.current?.selectionEnd ?? start;
        if (value.length - (end - start) + emoji.length > maxLength) return;
        onChange(`${value.slice(0, start)}${emoji}${value.slice(end)}`);
        setEmojiOpen(false);
        requestAnimationFrame(() => {
            if (usesTouchInput()) trigger.current?.focus();
            else input.current?.focus();
            input.current?.setSelectionRange(start + emoji.length, start + emoji.length);
        });
    };
    const closePickerOnEscape = event => {
        if (event.key === 'Escape') { setEmojiOpen(false); trigger.current?.focus(); }
    };
    // Escape는 포커스 가능한 검색·이모지 버튼에서 처리한다.
    const picker = <section className="reserve-chat-emoji-picker" id={id} aria-label="이모지 선택">
        <input ref={searchInput} type="search" value={query} onChange={event => setQuery(event.target.value)}
            onKeyDown={closePickerOnEscape}
            placeholder="이모지 검색" aria-label="이모지 검색" />
        <div className="reserve-chat-emoji-grid">
            {emojis.map(([emoji, keywords]) => <button key={emoji} type="button" disabled={blocked}
                aria-label={`${keywords.split(' ')[0]} ${emoji}`} onClick={() => selectEmoji(emoji)}
                onKeyDown={closePickerOnEscape}>{emoji}</button>)}
        </div>
        {emojis.length === 0 && <p><output>검색 결과가 없어요.</output></p>}
    </section>;
    // 전송 버튼: 보내는 중이면 (중단 가능 시) 중단 · 아니면 로딩, 평소에는 보내기.
    const canCancel = sending && Boolean(onCancel);
    const stopAnswer = canCancel && Boolean(cancelText);
    const canRestart = !blocked && Boolean(onRestart) && !value.trim() && !hasAttachments;
    let sendLabel = sendText;
    let sendIcon = <ArrowRightOutlined />;
    if (canCancel) {
        sendLabel = cancelText || '전송 요청 중단';
        sendIcon = stopAnswer ? <span className="reserve-chat-stop-glyph" aria-hidden="true" /> : <StopOutlined />;
    } else if (sending) {
        sendLabel = '보내는 중';
        sendIcon = <span aria-hidden="true"><SpinIndicator /></span>;
    } else if (canRestart) {
        sendLabel = '답변 이어서 받기';
        sendIcon = <ReloadOutlined aria-hidden="true" />;
    }
    const pasteFiles = event => {
        const selected = filesFromTransfer(event.clipboardData);
        if (!selected.length) return;
        event.preventDefault();
        if (!blocked && imageEnabled && !imageError) onStageFiles(selected);
    };
    const editor = <textarea ref={input} value={value} onChange={event => onChange(event.target.value)}
        onKeyDown={event => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) {
                event.preventDefault();
                if (!blocked && (value.trim() || hasAttachments)) onSend();
            }
        }} placeholder={placeholder} aria-label={inputLabel} maxLength={maxLength} rows={1} disabled={disabled} />;
    const emoji = <Popover trigger="click" placement="topLeft" content={picker} open={emojiOpen && !blocked}
        onOpenChange={open => {
            setEmojiOpen(open);
            if (open) { setQuery(''); if (usesTouchInput()) input.current?.blur(); }
        }}
        afterOpenChange={open => { if (open && !usesTouchInput()) searchInput.current?.focus(); }}>
        <button ref={trigger} type="button" className="reserve-chat-tool" aria-label="이모지 선택"
            onKeyDown={event => { if (event.key === 'Escape' && emojiOpen) { event.stopPropagation(); setEmojiOpen(false); } }}
            aria-expanded={emojiOpen && !blocked} aria-controls={emojiOpen && !blocked ? id : undefined} disabled={blocked}>
            <SmileOutlined />
        </button>
    </Popover>;

    const send = <button type="button" className="reserve-chat-send reserve-messenger-send" onClick={event => {
        if (canCancel) onCancel();
        else if (canRestart) onRestart();
        else onSend();
        if (stopAnswer && (!usesTouchInput() || event.detail === 0)) input.current?.focus({ preventScroll: true });
    }} disabled={!stopAnswer && (disabled || (sending ? !canCancel : (!canRestart && !value.trim() && !hasAttachments)))}
        aria-label={sendLabel} aria-busy={sending && !stopAnswer || undefined}>{sendIcon}</button>;
    const renderComposer = (control, previews, expanded = false) => {
        const above = (previews || imageError || attachmentError) && <>
            {previews && <div className="reserve-chat-composer-attachments" data-expanded={expanded || undefined}>
                <div className="reserve-chat-composer-attachments-clip">{previews}</div>
            </div>}
            {imageError && <DataState compact state="error" title={onStageFiles ? '첨부 설정을 불러오지 못했어요.' : '사진 첨부 설정을 불러오지 못했어요.'}
                error={imageError} onRetry={onImageRetry} retrying={imageRetrying} />}
            {attachmentError && <span role="alert" className="reserve-chat-attachment-error">{attachmentError}</span>}
        </>;
        return <ComposerSurface value={value} above={above} attachment={<>{control}{emoji}</>} editor={editor}
            onPaste={onStageFiles ? pasteFiles : undefined} actions={<>{modeControl}{send}</>} />;
    };
    if (typeof attachmentControl === 'function') {
        return attachmentControl((control, previews, expanded) => {
            const content = previews && attachments ? <>{previews}{attachments}</> : previews || attachments;
            return renderComposer(control, content, expanded || hasAttachments);
        });
    }
    if (attachmentControl != null) return renderComposer(attachmentControl, attachments, hasAttachments);
    return <ChatImagePicker file={file} onChange={onFileChange} files={files} onFilesChange={onFilesChange} onRemoveFile={onRemoveFile}
        enabled={imageEnabled || imageLoading || Boolean(imageError)} disabled={blocked || imageLoading || Boolean(imageError)}
        allowDocuments={allowDocuments} onStageFiles={onStageFiles} onMovePhoto={onMovePhoto} draftScope={draftScope}
        renderContent={(control, previews, expanded) => renderComposer(control, attachments ?? previews, expanded)} />;
}

ChatComposer.propTypes = {
    value: PropTypes.string.isRequired, onChange: PropTypes.func.isRequired, onSend: PropTypes.func.isRequired,
    sending: PropTypes.bool, disabled: PropTypes.bool, file: PropTypes.object,
    onFileChange: PropTypes.func, imageEnabled: PropTypes.bool, imageLoading: PropTypes.bool,
    imageError: PropTypes.any, imageRetrying: PropTypes.bool, onImageRetry: PropTypes.func,
    onCancel: PropTypes.func, cancelText: PropTypes.string, onRestart: PropTypes.func, maxLength: PropTypes.number, placeholder: PropTypes.string, inputLabel: PropTypes.string,
    sendText: PropTypes.string, inputRef: PropTypes.oneOfType([PropTypes.func, PropTypes.shape({ current: PropTypes.any })]),
    attachmentControl: PropTypes.oneOfType([PropTypes.node, PropTypes.func]), attachments: PropTypes.node,
    attachmentError: PropTypes.string, hasAttachments: PropTypes.bool, modeControl: PropTypes.node,
    files: PropTypes.arrayOf(PropTypes.object), onFilesChange: PropTypes.func, onRemoveFile: PropTypes.func, onMovePhoto: PropTypes.func,
    onStageFiles: PropTypes.func, allowDocuments: PropTypes.bool, draftScope: PropTypes.string,
};
