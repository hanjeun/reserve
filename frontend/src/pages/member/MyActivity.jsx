import { useEffect } from 'react';
import PropTypes from 'prop-types';
import { useQuery } from '@tanstack/react-query';
import { Navigate, useLocation, useSearchParams } from 'react-router-dom';
import DataState from '../../components/common/DataState';
import Pagination from '../../components/common/Pagination';
import TextLink from '../../components/common/TextLink';
import { StarFilled } from '../../components/common/icons';
import FeedPostCard from '../../components/feed/FeedPostCard';
import FeedSkeleton from '../../components/feed/FeedSkeleton';
import ReviewPhotos from '../../components/review/ReviewPhotos';
import { feedKeys, useFeedConfig } from '../../hooks/feedQueries';
import { isBlockingListReadError, isReadAccessDenied } from '../../hooks/liveUpdateQueries';
import { reviewKeys } from '../../hooks/queryKeys';
import useDocumentTitle from '../../hooks/useDocumentTitle';
import feedService from '../../services/feedService';
import reviewService from '../../services/reviewService';
import useAuthStore from '../../store/useAuthStore';
import { FEED_PAGE_SIZE, feedDate, feedPage, feedTotal } from '../../utils/feed';
import { storeDetailPath } from '../../utils/storePublicAddress';
import { FavoriteListing } from '../favorite/MyFavorites';
import { activityTab } from '../../constants/myActivity';
import MyActivityLayout from './MyActivityLayout';

function OwnReview({ review }) {
    const path = !review.moderationHidden && storeDetailPath({ publicId: review.storePublicId });
    return <article className="reserve-feed-post">
        <div className="reserve-feed-post-content">
            <header className="reserve-profile-activity-meta">
                {path ? <TextLink to={path} state={{ openReviewId: review.id }}>{review.storeName}</TextLink> : <strong>{review.storeName}</strong>}
                <span><StarFilled aria-hidden="true" /> {review.rating}점</span>
                {review.authorAlias && <span>{review.authorAlias}</span>}
                {review.moderationHidden && <span>관리자 숨김</span>}
                <time dateTime={review.createdAt}>{feedDate(review.createdAt, { dateOnly: true })}</time>
            </header>
            {review.title && <p className="reserve-review-title">{review.title}</p>}
            <p className="reserve-feed-post-text">{review.content}</p>
            <ReviewPhotos photos={review.photos || []} />
        </div>
    </article>;
}
OwnReview.propTypes = { review: PropTypes.object.isRequired };

function ActivityList({ query, posts = false, page }) {
    const [, setParams] = useSearchParams();
    const total = feedTotal(query.data);
    const lastPage = Math.max(1, Math.ceil(total / FEED_PAGE_SIZE));
    useEffect(() => {
        if (!query.isSuccess || query.isFetching || page <= lastPage) return;
        setParams(previous => { const next = new URLSearchParams(previous); next.set('page', String(lastPage)); return next; }, { replace: true });
    }, [query.isSuccess, query.isFetching, page, lastPage, setParams]);
    if (query.isPending) return <FeedSkeleton />;
    const label = posts ? '내 게시글' : '내 리뷰';
    const items = (query.data?.content || []).filter(item => item.mine === true && (!posts || ['PUBLISHED', 'HIDDEN'].includes(item.state)));
    const blocking = isBlockingListReadError(query.error, items);
    const notice = query.isError && <DataState state="error" subject={label} error={query.error}
        onRetry={query.refetch} retrying={query.isFetching} compact={!blocking} />;
    if (blocking) return notice;
    if (!items.length) return <DataState state="empty" kind={posts ? 'feed' : 'review'} title={posts ? '아직 작성한 게시글이 없어요.' : '아직 작성한 리뷰가 없어요.'} />;
    return <>
        {notice}
        <section className="reserve-feed-list" aria-label={label} aria-busy={query.isFetching}>
            {items.map(item => posts
                ? <FeedPostCard key={item.id} post={item} listItemId={`post:${item.id}`} showInteractions={false} />
                : <OwnReview key={item.id} review={item} />)}
        </section>
        {lastPage > 1 && <nav className="reserve-feed-pagination" aria-label={label + ' 페이지'}>
            <Pagination current={page} total={total} pageSize={FEED_PAGE_SIZE} showSizeChanger={false}
                onChange={value => setParams(previous => { const next = new URLSearchParams(previous); next.set('page', String(value)); return next; })} />
        </nav>}
    </>;
}
ActivityList.propTypes = { query: PropTypes.object.isRequired, posts: PropTypes.bool, page: PropTypes.number.isRequired };

function OwnPosts({ memberId, page }) {
    const config = useFeedConfig();
    const available = config.data?.enabled === true && !isReadAccessDenied(config.error);
    const params = { page: page - 1, size: FEED_PAGE_SIZE, drafts: false };
    const query = useQuery({ queryKey: [...feedKeys.mine(params), memberId], queryFn: ({ signal }) => feedService.myPosts(params, signal),
        enabled: available, retry: false });
    if (config.isPending) return <FeedSkeleton />;
    if (config.isError && !available) return <DataState state="error" subject="내 게시글" error={config.error} onRetry={config.refetch} retrying={config.isFetching} />;
    if (!available) return <DataState state="empty" kind="feed" title="피드를 준비하고 있어요." />;
    return <ActivityList query={query} page={page} posts />;
}
function OwnReviews({ memberId, page }) {
    const query = useQuery({ queryKey: reviewKeys.mine(memberId, page), retry: false,
        queryFn: ({ signal }) => reviewService.getMyReviews({ page: page - 1, size: FEED_PAGE_SIZE }, signal) });
    return <ActivityList query={query} page={page} />;
}
const collectionProps = { memberId: PropTypes.oneOfType([PropTypes.number, PropTypes.string]).isRequired, page: PropTypes.number.isRequired };
OwnPosts.propTypes = collectionProps;
OwnReviews.propTypes = collectionProps;

export default function MyActivity({ legacyFavorites = false }) {
    useDocumentTitle('내 활동');
    const location = useLocation();
    const [params, setParams] = useSearchParams();
    const memberId = useAuthStore(state => !state.authRestoring && !state.isLoggingOut && state.user?.termsAgreed !== false ? state.user?.id : null);
    if (legacyFavorites) {
        const next = new URLSearchParams(params);
        next.set('tab', 'favorites');
        return <Navigate to={{ pathname: '/my-activity', search: '?' + next, hash: location.hash }} state={location.state} replace />;
    }
    const tab = activityTab(params.get('tab'));
    const page = feedPage(params.get('page'));
    const changeTab = value => {
        if (value === tab) return;
        const next = new URLSearchParams(params);
        next.set('tab', value);
        for (const key of ['page', 'view', 'kind']) next.delete(key);
        setParams(next);
    };
    return <MyActivityLayout tab={tab} onChange={changeTab}>
        {memberId == null ? <FeedSkeleton /> : tab === 'favorites' ? <FavoriteListing embedded />
            : tab === 'reviews' ? <OwnReviews memberId={memberId} page={page} /> : <OwnPosts memberId={memberId} page={page} />}
    </MyActivityLayout>;
}
MyActivity.propTypes = { legacyFavorites: PropTypes.bool };
