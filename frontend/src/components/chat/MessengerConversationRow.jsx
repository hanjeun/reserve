import PropTypes from 'prop-types';
import MessengerAvatar from './MessengerAvatar';
import { conversationTitle, useSupportIdentity } from './messengerIdentity';
import { SupportAvatar, SupportBadge } from './SupportIdentity';
import ConversationRowActions from './ConversationRowActions';
import IdentityBadges from '../common/IdentityBadges';
import { useChatFlag } from '../../hooks/useChatPreferences';

const formatWhen = (iso) => {
    if (!iso) return '';
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return '';
    if (date.toDateString() === new Date().toDateString()) {
        return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
    }
    return `${date.getMonth() + 1}.${date.getDate()}`;
};

export default function MessengerConversationRow({ row, selected = false, owner = false, onSelect, hidden = false, onVisibilityChange, onLeave }) {
    const supportIdentity = useSupportIdentity();
    const title = conversationTitle(row, supportIdentity.name);
    const [previewEnabled] = useChatFlag('preview');
    const unread = Number.isSafeInteger(row.unread) ? Math.max(0, row.unread) : 0;
    const aiAnswered = owner && row.replyState === 'AI_ANSWERED';
    const unreadLabel = aiAnswered ? 'AI가 답변한 새 문의' : owner && row.replyState === 'NEEDS_REPLY'
        ? '답변이 필요한 새 문의' : '읽지 않은 메시지';
    const support = row.type === 'SUPPORT' && row.viewerRole === 'MEMBER';
    // 아이콘: 사람(관리자·사업자 시점) → 고객지원 → 가게 사진 → 기본 가게 아이콘.
    let icon;
    if (row.viewerRole === 'ADMIN' || owner || row.type === 'DIRECT') {
        icon = <MessengerAvatar imageSrc={row.counterpartProfileImage} variant="person" className="reserve-messenger-row-icon" />;
    } else if (row.type === 'SUPPORT') {
        icon = <SupportAvatar className="reserve-messenger-row-icon" />;
    } else {
        icon = <MessengerAvatar imageSrc={row.storeImageUrl} variant="store" className="reserve-messenger-row-icon" />;
    }
    const content = (
        <button type="button" className={`reserve-messenger-row${selected ? ' is-selected' : ''}`}
            onClick={onSelect} aria-current={selected ? 'true' : undefined}>
            {icon}
            <span className="reserve-messenger-row-copy">
                <span className="reserve-messenger-row-line">
                    <strong className="reserve-messenger-badged-title">
                        <span className="reserve-messenger-title-text">{title}</span>
                        {support ? <SupportBadge /> : <IdentityBadges badges={row.counterpartBadges} verifiedStore={row.verifiedBusiness} />}
                    </strong>
                    <time dateTime={row.lastMessageAt || undefined}>{formatWhen(row.lastMessageAt)}</time>
                </span>
                {row.blocked && <span className="reserve-messenger-sr-only">차단됨</span>}
                {previewEnabled && <span className="reserve-messenger-row-preview">{row.lastMessagePreview || '아직 메시지가 없어요.'}</span>}
            </span>
            {unread > 0 && <span className={`reserve-messenger-unread${aiAnswered ? ' is-ai-answered' : ''}`}
                aria-label={`${unreadLabel} ${unread}개`}>{unread > 99 ? '99+' : unread}</span>}
        </button>
    );
    return onVisibilityChange ? <ConversationRowActions title={title} hidden={hidden}
        onVisibilityChange={value => onVisibilityChange(row, value)} onLeave={onLeave && (() => onLeave(row))}>
        {content}
    </ConversationRowActions> : content;
}

MessengerConversationRow.propTypes = {
    row: PropTypes.object.isRequired,
    selected: PropTypes.bool,
    owner: PropTypes.bool,
    onSelect: PropTypes.func.isRequired,
    hidden: PropTypes.bool,
    onVisibilityChange: PropTypes.func,
    onLeave: PropTypes.func,
};
