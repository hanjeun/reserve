/*
 * 발신자·시간 간격별 묶음에서 마지막 시각만 표시하며 전송 대기는 시각과 구분한다.
 */
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { colors, fontSize, radius } from '../../styles/tokens';
import { SupportAvatar, SupportName } from './SupportIdentity';
import ChatImage from './ChatImage';
import ChatFileDownload from './ChatFileDownload';
import useChatPreferences from '../../hooks/useChatPreferences';
import ChatMessageActions from './ChatMessageActions';
import useChatMessageHold from './useChatMessageHold';
import useReducedMotion from '../../hooks/useReducedMotion';
import { chatAttachmentKind } from '../../utils/chatAttachments';
import DataState from '../common/DataState';
import { RollbackOutlined } from '../common/icons';
import ChatReplyQuote from './ChatReplyQuote';
import { canReplyToMessage } from './chatReply';

/** 이보다 더 벌어지면 같은 사람이 보냈어도 새 덩어리로 본다. */
const GROUP_GAP_MS = 5 * 60 * 1000;

const formatTime = (iso) => {
    if (!iso) return '';
    const d = new Date(iso);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

/** 두 메시지가 한 덩어리인가 — 같은 사람이 짧은 간격으로 보냈는가. */
const inSameGroup = (a, b) => {
    if (!a || !b || a.senderRole !== b.senderRole || Boolean(a.storeAiReply) !== Boolean(b.storeAiReply)) return false;
    const gap = Math.abs(new Date(b.createdAt) - new Date(a.createdAt));
    return Number.isFinite(gap) && gap < GROUP_GAP_MS;
};

const hasAttachment = message => !message.retracted && !message.expired && Boolean(message.imageUrl || message.fileUrl || message.localAttachment);

function AttachmentSurface({ message, roomId, thumbnailReadStartedAt, readOnly }) {
    const local = message.localAttachment;
    if (message.fileUrl || chatAttachmentKind(local) === 'document') return <ChatFileDownload key={message.fileUrl} url={message.fileUrl}
        filename={message.fileName || local?.name} bytes={message.fileBytes ?? local?.size} roomId={roomId} />;
    return <div className="reserve-chat-image-message">
        <ChatImage url={message.imageUrl} thumbnailUrl={message.imageThumbnailUrl} roomId={roomId}
            width={message.imageWidth} height={message.imageHeight} localFile={local}
            previewOnly={readOnly && Boolean(local)} thumbnailReadStartedAt={thumbnailReadStartedAt} compact />
    </div>;
}

export const ChatMessageRow = memo(function ChatMessageRow({
    message, isMine, first, last, atStart, searchMessageId, palette, roomId, reportRole, onRetracted, onHidden, thumbnailReadStartedAt,
    readOnly, timeTitle, onReply, replyTarget, onOpenReply,
}) {
    const { id, senderRole, content, createdAt, localSendId, pending, retracted, expired } = message;
    const attached = hasAttachment(message);
    const timestamp = pending ? !attached || last ? '보내는 중' : '' : last ? formatTime(createdAt) : '';
    const supportReply = senderRole === 'ADMIN' && !isMine;
    const corner = first && (isMine ? { borderTopRightRadius: 6 } : { borderTopLeftRadius: 6 });
    const marginTop = atStart ? 0 : first ? 10 : 2;
    const replyable = Boolean(onReply) && !readOnly && canReplyToMessage(message);
    const quote = message.replyToMessageId && <ChatReplyQuote target={replyTarget}
        onOpen={canReplyToMessage(replyTarget) && onOpenReply ? () => onOpenReply(replyTarget.id) : undefined} />;
    const meta = readOnly ? timestamp && <time className="reserve-chat-message-time" dateTime={createdAt} title={timeTitle}>{timestamp}</time>
        : <ChatMessageActions message={message} roomId={roomId} onReply={replyable ? onReply : undefined}
        onRetracted={isMine ? onRetracted : undefined} onHidden={onHidden}
        reportRole={isMine ? undefined : reportRole} timestamp={timestamp} />;
    return (
        <div className={attached ? 'reserve-chat-message-row reserve-chat-attachment-row' : 'reserve-chat-message-row'}
            data-message-id={id} data-replyable={replyable || undefined} aria-busy={pending || undefined}
            style={{ display: 'flex', justifyContent: isMine ? 'flex-end' : 'flex-start', alignItems: 'flex-end', gap: 6, marginTop }}>
            {supportReply && <span className="reserve-chat-sender-avatar-slot">
                {first && <SupportAvatar />}
            </span>}
            {!attached && isMine && meta}
            <div className={'reserve-chat-bubble-group' + (isMine && localSendId ? ' reserve-chat-bubble-group--sent' : '')
                + (attached ? ' has-photos' : '') + (isMine ? ' is-mine' : '')}
                style={{ maxWidth: supportReply ? '72%' : '78%' }}>
                {replyable && <span className="reserve-chat-swipe-reply-icon" aria-hidden="true"><RollbackOutlined /></span>}
                {supportReply && first && <span className="reserve-chat-sender-name"><SupportName /></span>}
                {message.storeAiReply && first && !retracted && !expired && <span className="reserve-chat-sender-name">AI 답변</span>}
                {(!attached || content) && <div className="reserve-chat-message-bubble" style={{
                    ...styles.bubble,
                    ...(isMine ? { background: palette.background, color: palette.foreground } : styles.bubbleTheirs),
                    ...corner,
                    ...(pending ? styles.bubblePending : null),
                    ...(retracted || expired ? styles.bubbleUnavailable : null),
                    ...(id === searchMessageId ? styles.bubbleHighlighted : null),
                }}>{quote}<span>{content}</span></div>}
                {attached && !content && quote}
                {attached && <div className="reserve-chat-attachment-line">
                    {isMine && meta}
                    <div className="reserve-chat-attachment-surface" data-pending={pending || undefined}
                        style={id === searchMessageId && !content ? styles.bubbleHighlighted : undefined}>
                        <AttachmentSurface message={message} roomId={roomId} thumbnailReadStartedAt={thumbnailReadStartedAt} readOnly={readOnly} />
                    </div>
                    {!isMine && meta}
                </div>}
            </div>
            {!attached && !isMine && meta}
        </div>
    );
});

/**
 * @param {Array}  messages 시간순 메시지
 * @param {string} mine     내 메시지로 볼 senderRole ('MEMBER' | 'ADMIN')
 */
const ChatBubbleList = ({ messages, mine, roomId, onRetracted, onHidden = onRetracted, reportRole, searchMessageId, emptyText,
    initialMessages, thumbnailReadStartedAt, onReply }) => {
    const confirmedMessages = useMemo(() => new Set(initialMessages), [initialMessages]);
    const { palette } = useChatPreferences();
    const holdHandlers = useChatMessageHold(roomId, onReply);
    const reducedMotion = useReducedMotion();
    const list = useRef(null);
    const byId = useMemo(() => new Map(messages.map(item => [item.id, item])), [messages]);
    const openReply = useCallback(id => {
        list.current?.querySelector(`[data-message-id="${id}"]`)?.scrollIntoView({ block: 'nearest', behavior: reducedMotion ? 'instant' : 'smooth' });
    }, [reducedMotion]);
    const timers = useRef(new Map());
    const [exits, setExits] = useState(new Map());
    const [exitRoom, setExitRoom] = useState(roomId);
    if (exitRoom !== roomId) {
        setExitRoom(roomId);
        setExits(new Map());
    }
    useEffect(() => {
        const active = timers.current;
        return () => {
            for (const timer of active.values()) clearTimeout(timer);
            active.clear();
        };
    }, [roomId]);
    const endExit = useCallback(id => {
        clearTimeout(timers.current.get(id));
        timers.current.delete(id);
        setExits(previous => {
            if (!previous.has(id)) return previous;
            const next = new Map(previous);
            next.delete(id);
            return next;
        });
    }, []);
    const hideMessage = useCallback(message => {
        if (!reducedMotion && message.hidden && Number.isSafeInteger(message.id)) {
            const row = list.current?.querySelector(`[data-message-id="${message.id}"]`);
            const height = row?.getBoundingClientRect().height;
            if (height > 0) {
                // 삭제한 본문 대신 이전 행의 공간만 접어요.
                const size = { roomId, height, marginTop: row.style.marginTop };
                setExits(previous => new Map(previous).set(message.id, size));
                clearTimeout(timers.current.get(message.id));
                timers.current.set(message.id, setTimeout(() => endExit(message.id), 240));
            }
        }
        onHidden(message);
    }, [endExit, onHidden, reducedMotion, roomId]);
    const visibleMessages = messages.filter(message => !message.hidden);
    const exitSize = message => {
        const size = exits.get(message.id);
        return !reducedMotion && size?.roomId === roomId ? size : null;
    };
    if (emptyText !== undefined && !visibleMessages.length && !messages.some(exitSize)) return <DataState state="empty" kind="message" title={emptyText} />;
    let visibleIndex = 0;
    return (
    <div ref={list} {...holdHandlers} style={{ display: 'flex', flexDirection: 'column' }}>
        {messages.map(m => {
            if (m.hidden) {
                const size = exitSize(m);
                return size ? <div key={m.localSendId ? `send:${m.localSendId}` : m.id}
                    className="reserve-chat-message-exit" aria-hidden="true"
                    style={{ height: size.height, marginTop: size.marginTop }} onAnimationEnd={() => endExit(m.id)} /> : null;
            }
            const index = visibleIndex++;
            const isMine = m.senderRole === mine;
            const key = isMine && m.localSendId ? `send:${m.localSendId}` : m.id;
            return <ChatMessageRow key={key} message={m} isMine={isMine} atStart={index === 0}
                first={!inSameGroup(visibleMessages[index - 1], m)} last={!inSameGroup(m, visibleMessages[index + 1])}
                searchMessageId={searchMessageId} palette={palette} roomId={roomId} reportRole={reportRole}
                thumbnailReadStartedAt={confirmedMessages.has(m) ? thumbnailReadStartedAt : undefined}
                onRetracted={onRetracted} onHidden={onHidden && hideMessage} onReply={onReply}
                replyTarget={byId.get(m.replyToMessageId)} onOpenReply={openReply} />;
        })}
    </div>
);
};

const styles = {
    bubble: {
        padding: '9px 13px',
        borderTopLeftRadius: radius.lg,
        borderTopRightRadius: radius.lg,
        borderBottomLeftRadius: radius.lg,
        borderBottomRightRadius: radius.lg,
        fontSize: fontSize.sm, lineHeight: 1.6, whiteSpace: 'pre-wrap', wordBreak: 'break-word',
    },
    bubbleTheirs: {
        background: colors.background.paper, color: colors.text.primary,
        border: `1px solid ${colors.border.light}`,
    },
    // 미확정 메시지는 색상을 유지하고 투명도로 구분한다.

    bubblePending: { opacity: 0.55 },
    bubbleUnavailable: { background: colors.background.subtle, color: colors.text.secondary, border: `1px solid ${colors.border.default}` },
    bubbleHighlighted: { outline: '2px solid ' + colors.primary.main, outlineOffset: 2 },
};

export default memo(ChatBubbleList);
