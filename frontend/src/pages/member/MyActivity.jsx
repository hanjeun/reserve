import { useEffect } from 'react';
import PropTypes from 'prop-types';
import { useQuery } from '@tanstack/react-query';
import { Navigate, useLocation, useSearchParams } from 'react-router-dom';
import DataState from '../../components/common/DataState';
import Pagination from '../../components/common/Pagination';
import FeedPostCard from '../../components/feed/FeedPostCard';
import FeedSkeleton from '../../components/feed/FeedSkeleton';
import ReviewRows from '../../components/review/ReviewRows';
import { feedKeys, useFeedConfig } from '../../hooks/feedQueries';
import useFeedActions from '../../hooks/useFeedActions';
import { isBlockingListReadError, isReadAccessDenied } from '../../hooks/liveUpdateQueries';
import { reviewKeys } from '../../hooks/queryKeys';
import useDocumentTitle from '../../hooks/useDocumentTitle';
import feedService from '../../services/feedService';
import reviewService from '../../services/reviewService';
import useAuthStore from '../../store/useAuthStore';
import { FEED_PAGE_SIZE, feedPage, feedTotal } from '../../utils/feed';
import { FavoriteListing } from '../favorite/MyFavorites';
import { activityTab } from '../../constants/myActivity';
import MyActivityLayout from './MyActivityLayout';

function ActivityList({ query, posts = false, page, renderItems }) {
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
    if (posts && !items.length) return <DataState state="empty" kind="feed" title="아직 작성한 게시글이 없어요." />;
    return <>
        {notice}
        <section className={posts ? 'reserve-feed-list' : 'reserve-reviews'} aria-label={label} aria-busy={query.isFetching}>
            {renderItems(items)}
        </section>
        {lastPage > 1 && <nav className="reserve-feed-pagination" aria-label={label + ' 페이지'}>
            <Pagination current={page} total={total} pageSize={FEED_PAGE_SIZE} showSizeChanger={false}
                onChange={value => setParams(previous => { const next = new URLSearchParams(previous); next.set('page', String(value)); return next; })} />
        </nav>}
    </>;
}
ActivityList.propTypes = { query: PropTypes.object.isRequired, posts: PropTypes.bool, page: PropTypes.number.isRequired, renderItems: PropTypes.func.isRequired };

function OwnPosts({ memberId, page }) {
    const config = useFeedConfig();
    const { onShare } = useFeedActions();
    const available = config.data?.enabled === true && !isReadAccessDenied(config.error);
    const params = { page: page - 1, size: FEED_PAGE_SIZE, drafts: false };
    const query = useQuery({ queryKey: [...feedKeys.mine(params), memberId], queryFn: ({ signal }) => feedService.myPosts(params, signal),
        enabled: available, retry: false });
    if (config.isPending) return <FeedSkeleton />;
    if (config.isError && !available) return <DataState state="error" subject="내 게시글" error={config.error} onRetry={config.refetch} retrying={config.isFetching} />;
    if (!available) return <DataState state="empty" kind="feed" title="피드를 준비하고 있어요." />;
    return <ActivityList query={query} page={page} posts renderItems={items => items.map(post =>
        <FeedPostCard key={post.id} post={post} listItemId={`post:${post.id}`} pageUpdatedAt={query.dataUpdatedAt} onShare={onShare} />)} />;
}
function OwnReviews({ memberId, page }) {
    const query = useQuery({ queryKey: reviewKeys.mine(memberId, page), retry: false,
        queryFn: ({ signal }) => reviewService.getMyReviews({ page: page - 1, size: FEED_PAGE_SIZE }, signal) });
    return <ActivityList query={query} page={page} renderItems={reviews =>
        <ReviewRows reviews={reviews} memberId={memberId} linked emptyTitle="아직 작성한 리뷰가 없어요." />} />;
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
            : tab === 'reviews' ? <OwnReviews key={memberId} memberId={memberId} page={page} /> : <OwnPosts key={memberId} memberId={memberId} page={page} />}
    </MyActivityLayout>;
}
MyActivity.propTypes = { legacyFavorites: PropTypes.bool };
