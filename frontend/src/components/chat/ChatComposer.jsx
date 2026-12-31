import { useCallback, useId, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import { Menu, Popover } from 'antd';
import { ArrowRightOutlined, PaperClipOutlined, PlusOutlined, ReloadOutlined, SmileOutlined, StopOutlined } from '../common/icons';
import { SpinIndicator } from '../common/Loading';
import DataState from '../common/DataState';
import Tooltip from '../common/Tooltip';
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
        // 첨부 영역이 닫힐 때 같은 관찰 주기에 대화 본문 높이까지 바뀌지 않게 해요.
        let frame = null;
        const observer = new ResizeObserver(() => {
            if (frame !== null) return;
            frame = requestAnimationFrame(() => {
                frame = null;
                resize();
            });
        });
        for (const node of [layout.current, left.current, right.current, probe.current]) observer.observe(node);
        return () => {
            observer.disconnect();
            if (frame !== null) cancelAnimationFrame(frame);
        };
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

function ComposerTools({ input, trigger, value, onChange, maxLength, blocked, draftScope, fileAction }) {
    const tools = useRef(null);
    const keyboardEntry = useRef(null);
    const attachSearch = useCallback(node => {
        if (node && !usesTouchInput()) node.focus({ preventScroll: true });
    }, []);
    const id = useId();
    const [panel, setPanel] = useState(null);
    const [fixed, setFixed] = useState(false);
    const [query, setQuery] = useState('');
    const open = Boolean(panel) && !blocked;
    const openTools = () => {
        // 고정 채팅창의 포털만 배경 스크롤과 분리해요.
        setFixed(Boolean(trigger.current?.closest('.reserve-messenger-panel-shell')));
        setPanel('tools');
        setQuery('');
    };
    const previousScope = useRef(draftScope);
    useLayoutEffect(() => {
        if (blocked || previousScope.current !== draftScope) setPanel(null);
        previousScope.current = draftScope;
    }, [blocked, draftScope]);
    const focusPanel = useCallback(() => {
        if (panel === 'tools' && keyboardEntry.current) {
            const list = tools.current?.menu?.list;
            if (!list || list.contains(list.ownerDocument.activeElement)) return;
            const items = list.querySelectorAll('[role="menuitem"]:not([aria-disabled="true"])');
            items[keyboardEntry.current === 'last' ? items.length - 1 : 0]?.focus({ preventScroll: true });
        }
    }, [panel]);
    // 포털의 메뉴는 작성창보다 늦게 마운트될 수 있다.
    const attachMenu = useCallback(menu => {
        tools.current = menu;
        if (menu) focusPanel();
    }, [focusPanel]);
    useLayoutEffect(focusPanel, [focusPanel]);
    const emojis = EMOJI.filter(([emoji, keywords]) => `${emoji} ${keywords}`.includes(query.trim().toLowerCase()));
    const selectEmoji = emoji => {
        const start = input.current?.selectionStart ?? value.length;
        const end = input.current?.selectionEnd ?? start;
        if (value.length - (end - start) + emoji.length > maxLength) return;
        onChange(`${value.slice(0, start)}${emoji}${value.slice(end)}`);
        setPanel(null);
        requestAnimationFrame(() => {
            if (usesTouchInput()) trigger.current?.focus();
            else input.current?.focus();
            input.current?.setSelectionRange(start + emoji.length, start + emoji.length);
        });
    };
    const closePickerOnEscape = event => {
        if (event.key !== 'Escape' || !panel) return;
        event.preventDefault();
        event.stopPropagation();
        setPanel(null);
        trigger.current?.focus({ preventScroll: true });
    };
    const handleMenuKey = event => {
        if (event.key === ' ' && event.target.getAttribute('role') === 'menuitem') {
            event.preventDefault();
            if (!event.repeat) event.target.click();
        } else if (event.key === 'Tab') {
            // 포털 밖의 원래 입력 순서에서 Tab 이동을 이어 간다.
            setPanel(null);
            trigger.current?.focus({ preventScroll: true });
        } else closePickerOnEscape(event);
    };
    const picker = <section className="reserve-chat-emoji-picker" id={id} aria-label="이모지 선택">
        <input ref={attachSearch} type="search" name="emoji-search" autoComplete="off" value={query} onChange={event => setQuery(event.target.value)}
            onKeyDown={closePickerOnEscape}
            placeholder="이모지 검색" aria-label="이모지 검색" />
        <div className="reserve-chat-emoji-grid">
            {emojis.map(([emoji, keywords]) => <button key={emoji} type="button" disabled={blocked}
                aria-label={`${keywords.split(' ')[0]} ${emoji}`} onClick={() => selectEmoji(emoji)}
                onKeyDown={closePickerOnEscape}>{emoji}</button>)}
        </div>
        {emojis.length === 0 && <p><output>검색 결과가 없어요.</output></p>}
    </section>;
    const showTools = panel !== 'emoji';
    return <Popover trigger="click" placement="topLeft" open={open} arrow={!showTools}
        classNames={{ root: fixed ? 'reserve-chat-panel-popover' : undefined, container: showTools ? 'reserve-chat-tools-popover' : undefined }}
        content={showTools ? <Menu ref={attachMenu} id={id} aria-label="채팅 입력 도구" className="reserve-chat-tools-menu" selectable={false}
            onKeyDown={handleMenuKey} items={[
                ...(fileAction ? [{ key: 'file', label: fileAction.label, disabled: fileAction.disabled, icon: <PaperClipOutlined aria-hidden="true" /> }] : []),
                { key: 'emoji', label: '이모지 선택', icon: <SmileOutlined aria-hidden="true" /> },
            ]} onClick={({ key, domEvent }) => {
                domEvent.preventDefault();
                domEvent.stopPropagation();
                if (panel !== 'tools' || blocked || (key === 'file' && fileAction?.disabled)) return;
                if (key === 'emoji') {
                    setPanel('emoji');
                    if (usesTouchInput()) trigger.current?.focus({ preventScroll: true });
                } else {
                    setPanel(null);
                    trigger.current?.focus({ preventScroll: true });
                    if (fileAction) trigger.current?.ownerDocument.getElementById(fileAction.id)?.click();
                }
            }} /> : picker}
        onOpenChange={next => {
            if (!next) { setPanel(null); return; }
            openTools();
            if (usesTouchInput()) input.current?.blur();
        }}
        afterOpenChange={visible => { if (visible) focusPanel(); }}>
        <Tooltip title="채팅 입력 도구" disabled={open}><button ref={trigger} type="button" className="reserve-chat-tool" aria-label="채팅 입력 도구"
            onClickCapture={event => { keyboardEntry.current = event.detail === 0 ? 'first' : null; }}
            onKeyDown={event => {
                if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && panel !== 'emoji') {
                    event.preventDefault();
                    keyboardEntry.current = event.key === 'ArrowUp' ? 'last' : 'first';
                    if (panel === 'tools') focusPanel();
                    else openTools();
                } else if (event.key === 'Tab') setPanel(null);
                else closePickerOnEscape(event);
            }} aria-haspopup="menu"
            aria-expanded={open} aria-controls={open ? id : undefined} disabled={blocked}>
            <span className="reserve-chat-attach-glyph" data-open={open} aria-hidden="true"><PlusOutlined /></span>
        </button></Tooltip>
    </Popover>;
}
ComposerTools.propTypes = {
    input: PropTypes.shape({ current: PropTypes.any }).isRequired, trigger: PropTypes.shape({ current: PropTypes.any }).isRequired,
    value: PropTypes.string.isRequired, onChange: PropTypes.func.isRequired, maxLength: PropTypes.number.isRequired,
    blocked: PropTypes.bool.isRequired, draftScope: PropTypes.string,
    fileAction: PropTypes.shape({ id: PropTypes.string.isRequired, label: PropTypes.string.isRequired, disabled: PropTypes.bool }),
};

/**
 * 고객·사업자·관리자 입력의 IME/길이/도구/전송 규칙을 한 관문에 둔다.
 * @param {import('prop-types').InferProps<typeof ChatComposer.propTypes>} props
 */
export default function ChatComposer({ value, onChange, onSend, sending = false, disabled = false,
    file, onFileChange, imageEnabled = false, imageLoading = false, onCancel, cancelText, onRestart,
    imageError, imageRetrying = false, onImageRetry,
    files, onFilesChange, onRemoveFile, onMovePhoto, onStageFiles, allowDocuments, draftScope,
    maxLength = 2000, placeholder = '메시지를 입력하세요', inputLabel = '메시지 입력', sendText = '보내기',
    inputRef, attachmentOptions, attachments, attachmentError, hasAttachments = Boolean(files?.length || file),
    modeControl }) {
    const input = useRef(null);
    useImperativeHandle(inputRef, () => input.current, []);
    const trigger = useRef(null);
    const blocked = disabled || sending;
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
    const send = <Tooltip title={sendLabel}><button type="button" className="reserve-chat-send reserve-messenger-send" onClick={event => {
        if (canCancel) onCancel();
        else if (canRestart) onRestart();
        else onSend();
        if (stopAnswer && (!usesTouchInput() || event.detail === 0)) input.current?.focus({ preventScroll: true });
    }}
        disabled={!stopAnswer && (disabled || (sending ? !canCancel : (!canRestart && !value.trim() && !hasAttachments)))} aria-label={sendLabel}
        data-action={stopAnswer ? 'stop' : canRestart ? 'restart' : undefined} aria-busy={sending && !stopAnswer || undefined}>
        {sendIcon}
    </button></Tooltip>;
    const onPaste = onStageFiles ? pasteFiles : undefined;
    const renderComposer = (control, previews, expanded, fileAction) => {
        const tools = <ComposerTools input={input} trigger={trigger} value={value} onChange={onChange} maxLength={maxLength}
            blocked={blocked} draftScope={draftScope} fileAction={fileAction} />;
        const above = (previews || attachments || imageError || attachmentError) && <>
            {(previews || attachments) && <div className="reserve-chat-composer-attachments" data-expanded={expanded || hasAttachments || undefined}>
                <div className="reserve-chat-composer-attachments-clip">{previews}{attachments}</div>
            </div>}
            {imageError && <DataState compact state="error" title={onStageFiles ? '첨부 설정을 불러오지 못했어요.' : '사진 첨부 설정을 불러오지 못했어요.'}
                error={imageError} onRetry={onImageRetry} retrying={imageRetrying} />}
            {attachmentError && <span role="alert" className="reserve-chat-attachment-error">{attachmentError}</span>}
        </>;
        return <ComposerSurface value={value} above={above} attachment={<>{control}{tools}</>} editor={editor}
            onPaste={onPaste} actions={<>{modeControl}{send}</>} />;
    };
    return <ChatImagePicker file={file} onChange={onFileChange} files={files} onFilesChange={onFilesChange} onRemoveFile={onRemoveFile}
        enabled={imageEnabled || imageLoading || Boolean(imageError)}
        disabled={blocked || imageLoading || Boolean(imageError) || Boolean(attachmentOptions?.disabled)}
        accept={attachmentOptions?.accept} maxBytes={attachmentOptions?.maxBytes}
        allowDocuments={allowDocuments} onStageFiles={onStageFiles} onMovePhoto={onMovePhoto} draftScope={draftScope}
        toolsRef={trigger} renderContent={renderComposer} />;
}

ChatComposer.propTypes = {
    value: PropTypes.string.isRequired, onChange: PropTypes.func.isRequired, onSend: PropTypes.func.isRequired,
    sending: PropTypes.bool, disabled: PropTypes.bool, file: PropTypes.object,
    onFileChange: PropTypes.func, imageEnabled: PropTypes.bool, imageLoading: PropTypes.bool,
    imageError: PropTypes.any, imageRetrying: PropTypes.bool, onImageRetry: PropTypes.func,
    onCancel: PropTypes.func, cancelText: PropTypes.string, onRestart: PropTypes.func, maxLength: PropTypes.number, placeholder: PropTypes.string, inputLabel: PropTypes.string,
    sendText: PropTypes.string, inputRef: PropTypes.oneOfType([PropTypes.func, PropTypes.shape({ current: PropTypes.any })]),
    attachmentOptions: PropTypes.shape({ disabled: PropTypes.bool, accept: PropTypes.string, maxBytes: PropTypes.number }),
    attachments: PropTypes.node,
    attachmentError: PropTypes.string, hasAttachments: PropTypes.bool,
    files: PropTypes.arrayOf(PropTypes.object), onFilesChange: PropTypes.func, onRemoveFile: PropTypes.func, onMovePhoto: PropTypes.func,
    onStageFiles: PropTypes.func, allowDocuments: PropTypes.bool, draftScope: PropTypes.string,
    modeControl: PropTypes.node,
};
