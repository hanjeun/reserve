import PropTypes from 'prop-types';
import { chatReplyText } from './chatReply';

export default function ChatReplyQuote({ target, onOpen, draft = false }: {
    target?: Parameters<typeof chatReplyText>[0]; onOpen?: () => void; draft?: boolean;
}) {
    const content = <>
        <strong>{draft ? '답장 작성 중' : '답장'}</strong>
        <span>{draft && !target ? '볼 수 없는 메시지' : chatReplyText(target)}</span>
    </>;
    return onOpen ? <button type="button" className="reserve-chat-reply-quote" aria-label="원본 메시지 보기"
        onClick={event => { event.stopPropagation(); onOpen(); }}>{content}</button>
        : <div className="reserve-chat-reply-quote">{content}</div>;
}

ChatReplyQuote.propTypes = { target: PropTypes.object, onOpen: PropTypes.func, draft: PropTypes.bool };
