import PropTypes from 'prop-types';
import { Link } from 'react-router-dom';
import { Avatar } from '../common';
import IdentityBadges from '../common/IdentityBadges';
import IconTool from '../common/IconTool';
import { CommentOutlined } from '../common/icons';
import ContentLikeButton from './ContentLikeButton';
import FeedItemMenu from './FeedItemMenu';
import FeedMediaStrip from './FeedMediaStrip';
import { authorPath, feedDate, feedMediaUrl, feedRelativeDate } from '../../utils/feed';
import { normalizePublicId } from '../../utils/publicAddress';

export default function FeedCommentRow({ item, actions, onAction, children, replies, threadPath }) {
    const removed = item.state !== 'PUBLISHED';
    const publicId = normalizePublicId(item.publicId);
    const profilePath = authorPath(item.author?.publicId);
    const name = item.author?.nickname;
    const mentionName = item.replyMention?.nickname;
    const mentionPath = authorPath(item.replyMention?.profilePublicId);
    const menu = actions ?? (!onAction ? [] : item.mine ? [
        { key: 'edit', label: '댓글 수정', icon: 'edit', onClick: () => onAction('edit') },
        { key: 'delete', label: '댓글 삭제', icon: 'delete', danger: true, onClick: () => onAction('delete') },
    ] : [{ key: 'report', label: '댓글 신고', icon: 'report', onClick: () => onAction('report') }]);
    const avatar = !removed && <Avatar src={item.author?.avatarUrl} size={32} referrerPolicy="no-referrer" />;
    return <div id={publicId ? 'comment-' + publicId : undefined} tabIndex={-1} className="reserve-feed-comment-block">
        <article className={`reserve-feed-comment is-thread-comment${threadPath && !removed ? ' is-linked-comment' : ''}`} data-list-item-id={'comment:' + item.id}
            aria-label={removed ? '삭제된 댓글' : name + '의 댓글'}>
            {threadPath && !removed && <Link to={threadPath} className="reserve-feed-post-body-link" tabIndex={-1} aria-hidden="true" />}
            <div className="reserve-feed-post-avatar">{!removed && profilePath
                ? <Link to={profilePath} aria-label={name + '의 프로필'}>{avatar}</Link> : avatar}</div>
            <div className="reserve-feed-comment-content">
                {!removed && <header className="reserve-feed-post-header">
                    <div className="reserve-feed-post-byline">
                        <span className="reserve-feed-post-identity">
                            {profilePath ? <Link className="reserve-feed-post-name reserve-identity-link" to={profilePath}><strong>{name}</strong></Link>
                                : <span className="reserve-feed-post-name"><strong>{name}</strong></span>}
                            <IdentityBadges badges={item.author?.badges} />
                        </span>
                        <time dateTime={item.createdAt} title={feedDate(item.createdAt)}>{feedRelativeDate(item.createdAt)}</time>
                    </div>
                    {menu.length > 0 && <FeedItemMenu label="댓글 메뉴" actions={menu} />}
                </header>}
                <p className={removed ? 'reserve-feed-note' : 'reserve-feed-post-text'}>{removed ? '삭제되거나 숨겨진 댓글이에요.' : <>
                    {mentionName && (mentionPath ? <Link className="reserve-feed-reply-mention" to={mentionPath}>@{mentionName}</Link>
                        : <span className="reserve-feed-reply-mention">@{mentionName}</span>)}{mentionName && item.content ? ' ' : null}{item.content}
                </>}</p>
                {!removed && children}
            </div>
        </article>
        {replies}
    </div>;
}

FeedCommentRow.propTypes = { item: PropTypes.object.isRequired, actions: PropTypes.array, onAction: PropTypes.func, children: PropTypes.node,
    replies: PropTypes.node, threadPath: PropTypes.string };

export function FeedCommentContent({ item, threadPath, onReply }) {
    return <>
        <FeedMediaStrip label="댓글" images={(item.images || []).map(image => ({ ...image, src: feedMediaUrl(image.url) })).filter(image => image.src)} />
        <div className="reserve-feed-comment-actions">
            {item.id != null && <ContentLikeButton type="COMMENT" targetId={item.id}
                initialStatus={{ liked: Boolean(item.liked), likeCount: item.likeCount || 0, commentCount: 0 }} />}
            {threadPath ? <IconTool label="댓글 보기" icon={<CommentOutlined aria-hidden="true" />} to={threadPath} />
                : onReply && <IconTool label="답글" icon={<CommentOutlined aria-hidden="true" />} onClick={onReply} />}
        </div>
    </>;
}

FeedCommentContent.propTypes = { item: PropTypes.object.isRequired, threadPath: PropTypes.string, onReply: PropTypes.func };
