import PropTypes from 'prop-types';
import { Link } from 'react-router-dom';
import { Avatar } from '../common';
import TextLink from '../common/TextLink';
import { storeDetailPath } from '../../utils/storePublicAddress';
import InterfaceIcon from '../common/InterfaceIcon';
import IdentityBadges from '../common/IdentityBadges';
import FeedMediaStrip from './FeedMediaStrip';
import FeedItemMenu from './FeedItemMenu';
import useDirectProfileChat from '../../hooks/useDirectProfileChat';
import PostInteractionBar from './PostInteractionBar';
import { authorPath, feedDate, feedRelativeDate, feedMediaUrl, feedStateLabel, postPath } from '../../utils/feed';
import { StoreNewsMetadata } from '../store-news/StoreNewsPresentation';

export default function FeedPostCard({ post, detail = false, preview = false, showInteractions = true, pageUpdatedAt, listItemId, onEdit, onDelete, onReport, onShare }) {
    const images = (post.images || []).map(image => ({ ...image, src: feedMediaUrl(image.url) })).filter(image => image.src);
    const author = post.author || {};
    const profilePath = !preview && authorPath(author.publicId);
    const state = feedStateLabel(post.state);
    const removed = post.state === 'DELETED';
    const status = post.interactionStatus;
    const canShowInteractions = pageUpdatedAt == null || (pageUpdatedAt > 0 && status?.type === 'POST' && status.targetId === post.id);
    const address = postPath(post.publicId);
    const storePath = storeDetailPath(post.store);
    const storeLink = (to, label, icon) => {
        const content = <>{icon}<span>{label}</span></>;
        return preview || !to ? <span className="reserve-text-link">{content}</span> : <TextLink to={to}>{content}</TextLink>;
    };
    const text = <>
        {preview && post.news && <div className="reserve-feed-news-heading"><h2>{post.news.title}</h2><StoreNewsMetadata item={post.news} />
            {post.news.conditions && <p className="reserve-feed-note">적용 조건: {post.news.conditions}</p>}</div>}
        {post.content && <p className={`reserve-feed-post-text${detail || preview ? '' : ' is-summary'}`}>{post.content}</p>}
    </>;
    const avatar = <Avatar src={author.avatarUrl} size={36} referrerPolicy="no-referrer" />;
    const name = <strong>{author.nickname || '프로필'}</strong>;
    const { openConversation, opening } = useDirectProfileChat(author.publicId);
    const actions = [
        !post.mine && !preview && !removed && profilePath && author.canMessage === true
            && { key: 'message', icon: 'comment', label: '메시지 보내기', disabled: opening, onClick: openConversation },
        post.mine && ['DRAFT', 'PUBLISHED'].includes(post.state) && onEdit && { key: 'edit', icon: 'edit', label: post.state === 'DRAFT' ? '임시저장 계속 작성' : '게시물 수정', onClick: () => onEdit(post) },
        post.mine && onDelete && { key: 'delete', icon: 'delete', label: '게시물 삭제', danger: true, onClick: () => onDelete(post) },
        !post.mine && onReport && { key: 'report', icon: 'report', label: '게시물 신고', onClick: () => onReport(post) },
    ];
    return <article className={`reserve-feed-post${!detail && !preview ? ' is-list-item' : ''}`} data-list-item-id={listItemId} aria-label={`${author.nickname || '회원'}의 게시물`}>
        <div className="reserve-feed-post-avatar">{profilePath
            ? <Link to={profilePath} aria-label={`${author.nickname}의 프로필`}>{avatar}</Link> : avatar}</div>
        <div className="reserve-feed-post-content">
        <header className="reserve-feed-post-header">
            <div className="reserve-feed-post-byline">
                <span className="reserve-feed-post-identity">
                    {profilePath ? <Link className="reserve-feed-post-name reserve-identity-link" to={profilePath}>{name}</Link>
                        : <span className="reserve-feed-post-name">{name}</span>}
                    {!removed && <IdentityBadges badges={author.badges} />}
                </span>
                <time dateTime={post.createdAt} title={feedDate(post.createdAt)}>{feedRelativeDate(post.createdAt)}</time>
                {state && <span className="reserve-feed-post-meta">{state}</span>}
            </div>
            {!preview && !removed && <FeedItemMenu label="게시물 메뉴" actions={actions} />}
        </header>
        {removed ? <p className="reserve-feed-note">삭제된 게시물이에요.</p> : <>
            {detail || preview || !address ? text : <Link className="reserve-feed-post-body-link" to={address} aria-label="게시물 상세 보기">
                {text}<span className="reserve-discovery-visually-hidden">게시물 상세 보기</span>
            </Link>}
            {images.length > 0 && <div className="reserve-feed-gallery"><FeedMediaStrip images={images} /></div>}
            {post.store && <div className="reserve-feed-store-links">
                {storeLink(storePath, post.store.name, <InterfaceIcon name="store" />)}
                {post.store.reservationEnabled && storeLink(storePath, '예약', <InterfaceIcon name="calendar" />)}
                {post.store.waitingEnabled && storeLink(storePath, '웨이팅', <InterfaceIcon name="clock" />)}
                {storeLink(`/messages?storeId=${post.store.id}`, '문의', <InterfaceIcon name="comment" />)}
            </div>}
        </>}
        {showInteractions && canShowInteractions && !preview && post.state === 'PUBLISHED' && <PostInteractionBar type="POST" targetId={post.id}
            initialStatus={pageUpdatedAt == null ? undefined : status} pageUpdatedAt={pageUpdatedAt}
            postPublicId={post.publicId} onShare={address && onShare ? () => onShare(post) : undefined} />}
        {preview && <div className="reserve-feed-interactions reserve-feed-preview-actions" aria-hidden="true">
            <span><InterfaceIcon name="heart" /></span><span><InterfaceIcon name="comment" /></span><span><InterfaceIcon name="share" /></span>
        </div>}
        </div>
    </article>;
}
FeedPostCard.propTypes = { post: PropTypes.object.isRequired, detail: PropTypes.bool, preview: PropTypes.bool, listItemId: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
    showInteractions: PropTypes.bool, pageUpdatedAt: PropTypes.number, onEdit: PropTypes.func, onDelete: PropTypes.func, onReport: PropTypes.func, onShare: PropTypes.func };
