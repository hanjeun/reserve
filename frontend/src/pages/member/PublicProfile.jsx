import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Tabs } from 'antd';
import PropTypes from 'prop-types';
import Pagination from '../../components/common/Pagination';
import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Navigate, useLocation, useNavigate, useParams } from 'react-router-dom';
import { Avatar, Button, DataState, PageContainer, PageTitle } from '../../components/common';
import AnimatedContent from '../../components/common/AnimatedContent';
import ListFilter from '../../components/common/ListFilter';
import { ArrowLeftOutlined, CommentOutlined } from '../../components/common/icons';
import InterfaceIcon from '../../components/common/InterfaceIcon';
import IdentityBadges from '../../components/common/IdentityBadges';
import IconTool from '../../components/common/IconTool';
import { useGlassPreview } from '../../components/common/glassPreviewContext';
import FeedEditor from '../../components/feed/FeedEditor';
import useAuthStore from '../../store/useAuthStore';
import useDirectProfileChat from '../../hooks/useDirectProfileChat';
import { ProfileHeart } from '../../components/feed/ProfileFavorites';
import FeedPostCard from '../../components/feed/FeedPostCard';
import FeedCommentRow, { FeedCommentContent } from '../../components/feed/FeedCommentRow';
import FeedModalLoading from '../../components/feed/FeedModalLoading';
import FeedSkeleton, { FeedPageSkeleton, ProfileStoreResultsSkeleton, ProfileStoreSkeleton } from '../../components/feed/FeedSkeleton';
import ReviewRows from '../../components/review/ReviewRows';
import StoreCard from '../../components/store/StoreCard';
import StoreListRow from '../../components/store/StoreListRow';
import StoreListViewToggle from '../../components/store/StoreListViewToggle';
import { feedKeys, useFeedConfig, useFeedProfile } from '../../hooks/feedQueries';
import { reviewKeys } from '../../hooks/queryKeys';
import useDocumentTitle from '../../hooks/useDocumentTitle';
import useFeedActions from '../../hooks/useFeedActions';
import useInitialLoading from '../../hooks/useInitialLoading';
import feedService from '../../services/feedService';
import reviewService from '../../services/reviewService';
import { FavoriteListing } from '../favorite/MyFavorites';
import { authorPath, FEED_PAGE_SIZE, feedPage, feedTotal, ownProfileTabs, postCommentsPath, PROFILE_TAB_LABELS } from '../../utils/feed';
import { normalizePublicId } from '../../utils/publicAddress';
import { pathFromLocation, saveRedirect } from '../../utils/redirect';
import useListQueryNormalization, { useListSearchParams } from '../../hooks/useListQueryNormalization';
import useGoBack from '../../hooks/useGoBack';
import useListRefreshAnchor from '../../hooks/useListRefreshAnchor';
import { httpStatusOf, isMissingRequestError } from '../../utils/listErrorMessage';
import { isBlockingListReadError, isReadAccessDenied, refetchFailedReads } from '../../hooks/liveUpdateQueries';

const FeedReportModal = lazy(() => import('../../components/feed/FeedReportModal'));
const ServiceReportForm = lazy(() => import('../../components/report/ServiceReportForm'));
const retryRead = (count, error) => httpStatusOf(error) !== 429 && !isReadAccessDenied(error) && count < 1;
const STORE_OPTION_PAGE_SIZE = 100;

const sections = {
    posts: { label: PROFILE_TAB_LABELS.posts, subject: '게시물을', empty: '공개한 게시물이 없어요.', read: 'authorPosts' },
    comments: { label: PROFILE_TAB_LABELS.comments, subject: '댓글을', empty: '공개한 댓글이 없어요.', read: 'authorComments' },
    stores: { label: PROFILE_TAB_LABELS.stores, subject: '가게를', empty: '공개한 가게가 없어요.', read: 'authorStores' },
    reviews: { label: PROFILE_TAB_LABELS.reviews, subject: '리뷰를', empty: '공개한 리뷰가 없어요.', read: 'authorReviews' },
    favorites: { label: PROFILE_TAB_LABELS.favorites },
};

function ProfileComments({ items, author, busy }) {
    const navigate = useNavigate();
    return <section className="reserve-feed-comments" aria-label="공개 댓글" aria-busy={busy}>
        {items.map(comment => {
            const path = postCommentsPath(comment.postPublicId, comment.commentPublicId);
            const item = comment.comment ?? { ...comment, publicId: comment.commentPublicId, author, state: 'PUBLISHED' };
            return <FeedCommentRow key={comment.commentPublicId} item={item} threadPath={path}
                onAction={path && item.id != null ? action => navigate(path, { state: { profileCommentAction: action } }) : undefined}>
                <FeedCommentContent item={item} threadPath={path} />
            </FeedCommentRow>;
        })}
    </section>;
}
ProfileComments.propTypes = { items: PropTypes.array.isRequired, author: PropTypes.object, busy: PropTypes.bool };

function ProfileMessageAction({ publicId }) {
    const { openConversation, opening } = useDirectProfileChat(publicId);
    return <IconTool label="메시지 보내기" icon={<CommentOutlined aria-hidden="true" />} onClick={openConversation} loading={opening} />;
}
ProfileMessageAction.propTypes = { publicId: PropTypes.string.isRequired };

function PublicProfile({ own = false }) {
    const glass = useGlassPreview();
    const { publicId: routeId } = useParams();
    const navigate = useNavigate();
    const location = useLocation();
    const goBack = useGoBack('/');
    const user = useAuthStore(state => state.isLoggedIn && !state.isLoggingOut ? state.user : null);
    const sessionRevision = useAuthStore(state => state.sessionRevision);
    const viewer = `${user?.id ?? 'guest'}:${sessionRevision}`;
    const [editingPost, setEditingPost] = useState(null);
    const [editorMounted, setEditorMounted] = useState(false);
    const [reportId, setReportId] = useState(null);
    const [reportMounted, setReportMounted] = useState(false);
    const [reviewReport, setReviewReport] = useState(null);
    const validRouteId = Boolean(authorPath(routeId));
    const [params, setParams] = useListSearchParams();
    useListQueryNormalization(params);
    const page = feedPage(params.get('page'));
    const requested = params.get('tab');
    const config = useFeedConfig(!own || !['reviews', 'favorites'].includes(requested));
    const publicAuthor = useQuery({ queryKey: feedKeys.author(routeId, viewer), queryFn: ({ signal }) => feedService.author(routeId, signal),
        enabled: !own && validRouteId, retry: retryRead });
    const fallbackOwner = Boolean(!own && validRouteId && user && publicAuthor.data?.mine == null && config.data?.enabled);
    const ownProfile = useFeedProfile(Boolean(user) && (own || fallbackOwner));
    const author = own ? ownProfile : publicAuthor;
    const publicId = own ? ownProfile.data?.publicId : routeId;
    const validId = own ? Boolean(user?.id) : validRouteId;
    const owner = Boolean(user?.id && (own || (author.data?.mine ?? (!isReadAccessDenied(ownProfile.error) && ownProfile.data?.publicId === publicId))));
    const identity = author.data ?? (own && user ? { nickname: user.name, avatarUrl: user.profileImageUrl || user.profileImage } : null);
    const authorUnavailable = isReadAccessDenied(author.error) || isMissingRequestError(author.error);
    const activityAvailable = author.data?.activityAvailable === true;
    const candidates = config.data?.enabled || (own && config.data == null) ? ['posts', 'comments', 'stores', 'reviews'] : ['stores', 'reviews'];
    const access = author.data?.activityAccess;
    const publicTabs = access ? candidates.filter(key => access[key] === true) : config.data?.enabled || activityAvailable ? candidates : [];
    const ownerTabs = authorPath(publicId) ? publicTabs : [];
    const tabs = owner ? ownProfileTabs({ comments: ownerTabs.includes('comments'), stores: ownerTabs.includes('stores') }) : publicTabs;
    // 내 프로필의 응답을 기다리는 동안 댓글·가게 자리는 유지하고 조회는 허용된 탭으로만 제한해요.
    const visibleTabs = own && owner && author.isPending ? ownProfileTabs({ comments: config.data?.enabled !== false }) : tabs;
    const active = tabs.includes(requested) ? requested : tabs[0];
    const storeView = params.get('view') === 'list' ? 'list' : 'cards';
    const requestedStore = normalizePublicId(params.get('store'));
    const storeFilter = active === 'stores' ? requestedStore : null;
    const section = sections[active];
    const ownPosts = owner && active === 'posts';
    const ownReviews = owner && active === 'reviews';
    const favorites = owner && active === 'favorites';
    const policyDenied = isReadAccessDenied(config.error) && !ownReviews && !favorites;
    const legacyRestricted = !access && active !== 'posts' && !activityAvailable;
    const waitingForProfile = author.isPending && (!own || requested === 'stores' || requested === 'comments');
    const listEnabled = validId && !waitingForProfile && !authorUnavailable && !policyDenied && (ownReviews || (ownPosts ? config.data?.enabled === true
        : Boolean(author.data && section?.read) && !legacyRestricted));
    const listParams = { page: page - 1, size: FEED_PAGE_SIZE, ...(storeFilter ? { store: storeFilter } : {}) };
    const privatePostParams = { ...listParams, drafts: false };
    const list = useQuery({ queryKey: ownPosts ? [...feedKeys.mine(privatePostParams), user.id]
        : ownReviews ? reviewKeys.mine(user.id, page) : feedKeys.authorActivity(publicId, active, listParams, viewer),
        queryFn: ({ signal }) => ownPosts ? feedService.myPosts(privatePostParams, signal)
            : ownReviews ? reviewService.getMyReviews(listParams, signal) : feedService[section.read](publicId, listParams, signal), enabled: listEnabled,
        staleTime: 30_000, placeholderData: (previous, query) => !ownPosts && !ownReviews && query && query.queryKey[2] === publicId && query.queryKey[3] === active
            && query.queryKey[5] === viewer && query.queryKey[4]?.store === listParams.store ? keepPreviousData(previous) : undefined, retry: retryRead });
    const total = feedTotal(list.data);
    const pendingStores = active === 'stores' && !list.data && list.isPending;
    const initialStores = useInitialLoading(active !== 'stores' || pendingStores);
    const needsStoreOptions = listEnabled && active === 'stores' && (storeFilter != null || total > FEED_PAGE_SIZE);
    const storeOptions = useInfiniteQuery({ queryKey: feedKeys.authorActivity(publicId, 'store-options', {}, viewer),
        queryFn: ({ pageParam, signal }) => feedService.authorStores(publicId, { page: pageParam, size: STORE_OPTION_PAGE_SIZE }, signal),
        enabled: needsStoreOptions,
        initialPageParam: 0, retry: retryRead, staleTime: 30_000,
        getNextPageParam: (last, pages) => pages.length * STORE_OPTION_PAGE_SIZE < feedTotal(last) ? pages.length : undefined });
    const listRef = useRef(null);
    // 가게 선택 목록도 같은 공개 범위이므로 한쪽에서 접근이 거부되면 기존 카드까지 감춘다.
    const optionsDenied = needsStoreOptions && isReadAccessDenied(storeOptions.error);
    const accessesDenied = policyDenied || authorUnavailable || optionsDenied || listEnabled && isReadAccessDenied(list.error);
    const blockingError = listEnabled && (accessesDenied || isBlockingListReadError(list.error, list.data?.content));
    const authorFailure = validId && author.isError && (authorUnavailable || !own && !author.data);
    const configFailure = config.isError && (!config.data || !config.data.enabled);
    const initialConfig = config.isPending && !config.data;
    const reads = [config, ...(validId ? [author] : []), ...(listEnabled ? [list] : []),
        ...(optionsDenied ? [storeOptions] : []), ...(fallbackOwner ? [ownProfile] : [])];
    const background = !authorFailure && !blockingError && !configFailure
        && [...(listEnabled ? [list] : []), author, config].find(query => query.isError && query.data !== undefined);
    const profileFailure = !authorFailure && !blockingError && !background && fallbackOwner && list.data && ownProfile.isError;
    const retrying = reads.some(query => query.isFetching);
    const retryReads = () => refetchFailedReads(reads);
    useListRefreshAnchor(listRef, [publicId, active, page, storeFilter].join(':'), list.isFetching && !list.isPlaceholderData,
        accessesDenied ? null : list.data);
    const totalPages = Math.max(1, Math.ceil(total / FEED_PAGE_SIZE));
    useEffect(() => {
        if (!listEnabled || !list.isSuccess || list.isFetching || list.isPlaceholderData || page <= totalPages) return;
        setParams(previous => {
            if (previous.get('page') !== params.get('page') || previous.get('tab') !== params.get('tab')
                || previous.get('store') !== params.get('store')) return previous;
            const next = new URLSearchParams(previous);
            next.set('page', String(totalPages));
            return next;
        }, { replace: true });
    }, [listEnabled, list.isSuccess, list.isFetching, list.isPlaceholderData, page, totalPages, params, setParams]);

    const { onDelete, onShare, requestReport } = useFeedActions();
    const requireLogin = () => {
        saveRedirect(pathFromLocation(location));
        navigate('/login', { state: { from: location } });
    };
    const setStoreFilter = value => {
        setParams(previous => {
            const next = new URLSearchParams(previous);
            if (value === 'all') next.delete('store');
            else next.set('store', value);
            next.delete('page');
            return next;
        });
    };
    useDocumentTitle(!accessesDenied && identity?.nickname ? identity.nickname + '의 프로필' : '프로필');
    const renderList = () => {
        if (!validId) return <DataState state="empty" title="프로필을 찾을 수 없어요." />;
        if (policyDenied) return <DataState state="error" title="활동을 불러오지 못했어요." error={config.error}
            onRetry={retryReads} retrying={retrying} />;
        if (authorFailure) return <DataState state={isMissingRequestError(author.error) ? 'empty' : 'error'} requestType="detail"
            title="프로필을 불러올 수 없어요." error={author.error} onRetry={isMissingRequestError(author.error) ? undefined : retryReads} retrying={retrying} />;
        if (blockingError) return <DataState state="error" title={section.subject + ' 불러오지 못했어요.'} error={optionsDenied ? storeOptions.error : list.error}
            onRetry={retryReads} retrying={retrying} />;
        if (!section && configFailure) return <DataState state="error" title="활동을 불러오지 못했어요." error={config.error}
            onRetry={retryReads} retrying={retrying} />;
        if (!section) return <DataState state="empty" kind="feed" title="프로필에 표시할 활동이 없어요." />;
        if (favorites) return <FavoriteListing embedded />;
        if (ownPosts && initialConfig) return <FeedSkeleton />;
        if (ownPosts && !config.data?.enabled) return configFailure
            ? <DataState state="error" subject="게시물" error={config.error} onRetry={config.refetch} retrying={config.isFetching} />
            : <DataState kind="feed" title="피드를 준비하고 있어요." />;
        if (legacyRestricted && !ownReviews) return <DataState state="empty" kind="feed" title={section.label + ' 목록을 아직 공개하지 않았어요.'} />;
        const kind = active === 'reviews' ? 'review' : 'feed';
        if (pendingStores && initialStores) return <ProfileStoreSkeleton list={storeView === 'list'} hasFilter={Boolean(storeFilter)} />;
        if (active !== 'stores' && !list.data && list.isPending) return <FeedSkeleton />;
        const items = (list.data?.content ?? []).filter(item => !ownPosts && !ownReviews
            || item.mine === true && (!ownPosts || ['PUBLISHED', 'HIDDEN'].includes(item.state)));
        if (active === 'stores' && (items.length || storeFilter || pendingStores)) {
            const stores = new Map((storeOptions.data?.pages.flatMap(result => result.content) ?? []).map(store => [store.publicId, store]));
            for (const store of items) stores.set(store.publicId, store);
            const options = [{ value: 'all', label: '전체 가게' }, ...Array.from(stores.values(), store => ({ value: store.publicId, label: store.name }))];
            return <div className="reserve-profile-stores">
                <div className="reserve-favorites-toolbar">
                    <StoreListViewToggle view={storeView} cardsLabel="카드형 보기로 전환" onChange={value => setParams(previous => {
                        const next = new URLSearchParams(previous);
                        if (value === 'cards') next.delete('view');
                        else next.set('view', value);
                        return next;
                    }, { replace: true })} />
                    {(stores.size > 1 || storeFilter || pendingStores) && <ListFilter label="프로필 가게 필터" selects={[{
                        key: 'store', ariaLabel: '가게 선택', value: storeFilter || 'all', options, onChange: setStoreFilter,
                        loading: storeOptions.isFetching && !storeOptions.isFetchingNextPage,
                        extra: storeOptions.hasNextPage && <Button size="sm" variant="ghost-sm" loading={storeOptions.isFetchingNextPage}
                            onClick={() => storeOptions.fetchNextPage({ cancelRefetch: false })}>가게 더 보기</Button>,
                    }]} />}
                </div>
                {storeOptions.isError && <DataState compact state="error" subject="가게 선택 목록" error={storeOptions.error}
                    onRetry={storeOptions.refetch} retrying={storeOptions.isFetching} />}
                <AnimatedContent motionKey={JSON.stringify([storeView, storeFilter, page])} ready={!pendingStores && !list.isPlaceholderData}>
                    {pendingStores ? <ProfileStoreResultsSkeleton list={storeView === 'list'} />
                        : items.length ? <div className={storeView === 'list' ? 'reserve-store-list-rows' : 'rsv-store-grid'} aria-busy={list.isFetching}>
                            {items.map(item => {
                                const store = { ...item, id: item.id ?? item.publicId };
                                return storeView === 'list' ? <StoreListRow key={item.publicId} store={store} />
                                    : <StoreCard key={item.publicId} store={store} />;
                            })}
                        </div> : <DataState state="empty" kind="store" title="이 가게를 볼 수 없어요." />}
                </AnimatedContent>
            </div>;
        }
        if (!items.length) return <DataState state="empty" kind={kind}
            title={ownPosts ? '아직 작성한 게시물이 없어요.' : ownReviews ? '아직 작성한 리뷰가 없어요.' : section.empty} />;
        if (active === 'comments') return <ProfileComments items={items} author={author.data} busy={list.isFetching} />;
        if (active === 'reviews') {
            // 공개 프로필의 상호 링크는 공개 목록이 내려준 이름만 사용한다.
            const reviews = ownReviews ? items : items.map(row => ({ ...(row.review ?? row), profileStoreName: row.storeName }));
            return <ReviewRows reviews={reviews} memberId={user?.id} linked
                onLogin={requireLogin} onReport={id => setReviewReport({ id, viewer, open: true })} />;
        }
        return <div className="reserve-feed-list" aria-busy={list.isFetching}>{items.map(post => <FeedPostCard key={post.id} post={post} listItemId={'post:' + post.id}
            pageUpdatedAt={ownPosts ? list.dataUpdatedAt : undefined}
            onEdit={owner ? item => { setEditingPost(item); setEditorMounted(true); } : undefined}
            onDelete={onDelete} onShare={onShare} onReport={item => requestReport(item, id => { setReportId(id); setReportMounted(true); })} />)}</div>;
    };

    if (validId && waitingForProfile) {
        return <FeedPageSkeleton kind="feed-author" ownProfile={own} enabled={config.data?.enabled !== false}
            profileTab={own || requested === 'stores' ? requested : undefined}
            profileList={storeView === 'list'} profileFilter={Boolean(requestedStore)} />;
    }

    return <PageContainer ref={listRef} size="md" paddingTop="12px" paddingX="0px" paddingBottom="40px"
        style={{ maxWidth: 640, backgroundColor: 'transparent' }}
        className="reserve-feed-page" aria-labelledby="feed-author-title">
        <div className="reserve-profile-heading">
            <header className="reserve-feed-heading">
                <IconTool kind="navigation" label="이전 화면으로 돌아가기" icon={<ArrowLeftOutlined aria-hidden="true" />} onClick={goBack} />
                <PageTitle level={1} id="feed-author-title">프로필</PageTitle>
            </header>
            {!accessesDenied && identity && <div className="reserve-feed-profile">
                <Avatar src={identity.avatarUrl} size={64} referrerPolicy="no-referrer" />
                <div><h2 className="reserve-identity-name">{identity.nickname}<IdentityBadges badges={identity.badges} /></h2><p>{identity.bio?.trim() || '소개가 없어요.'}</p></div>
                {owner && <IconTool label="프로필 수정" icon={<InterfaceIcon name="edit" />} onClick={() => navigate('/my-page?tab=profile')} />}
                {!owner && user && <ProfileHeart publicId={publicId} />}
                {!owner && user && identity.canMessage === true && <ProfileMessageAction key={`${publicId}:${viewer}`} publicId={publicId} />}
            </div>}
            {!accessesDenied && owner && activityAvailable && !author.data?.visibility
                && <p className="reserve-feed-note">가게·댓글·리뷰의 공개 범위는 프로필 수정에서 정할 수 있어요.</p>}
            {!accessesDenied && identity && visibleTabs.length > 1 && <Tabs className="reserve-pill-tabs reserve-profile-tabs" activeKey={active} tabBarGutter={8}
                items={visibleTabs.map((key, index) => ({ key, disabled: !tabs.includes(key), label: glass
                    ? <glass.TabLabel value={key} active={active} first={index === 0}>{sections[key].label}</glass.TabLabel>
                    : sections[key].label }))}
                onChange={key => setParams(previous => { const next = new URLSearchParams(previous); next.set('tab', key);
                    for (const option of ['page', 'view', 'kind', 'store']) next.delete(option); return next; })} />}
        </div>
        {profileFailure && <DataState compact state="error" title="프로필을 불러오지 못했어요." error={ownProfile.error} onRetry={retryReads} retrying={retrying} />}
        {!accessesDenied && background && <DataState compact state="error" title={(section?.subject || '활동을') + ' 갱신하지 못했어요.'}
            error={background.error} onRetry={retryReads} retrying={retrying} />}
        {initialConfig && !section ? <FeedSkeleton /> : renderList()}
        {listEnabled && !accessesDenied && !blockingError && total > FEED_PAGE_SIZE && <nav className="reserve-feed-pagination" aria-label={section.label + ' 목록 페이지'}>
            <Pagination current={page} total={total} pageSize={FEED_PAGE_SIZE} showSizeChanger={false}
                onChange={value => { const next = new URLSearchParams(params); next.set('page', String(value)); setParams(next); window.scrollTo({ top: 0, left: 0, behavior: 'instant' }); }} />
        </nav>}
        {editorMounted && owner && config.data?.enabled && !accessesDenied && <FeedEditor open={Boolean(editingPost)} post={editingPost}
            config={config.data} onClose={() => setEditingPost(null)} onSaved={() => setEditingPost(null)} />}
        <Suspense fallback={<FeedModalLoading kind="report" open={Boolean(reportId)} onClose={() => setReportId(null)} />}>
            {reportMounted && <FeedReportModal postId={reportId} onClose={() => setReportId(null)} />}
        </Suspense>
        {reviewReport?.viewer === viewer && !accessesDenied && <Suspense fallback={null}>
            <ServiceReportForm target={{ type: 'REVIEW', id: reviewReport.id }} open={reviewReport.open}
                onClose={() => setReviewReport(current => ({ ...current, open: false }))} afterClose={() => setReviewReport(null)} />
        </Suspense>}
    </PageContainer>;
}
PublicProfile.propTypes = { own: PropTypes.bool };

function LegacyProfileRoute() {
    const { publicId } = useParams();
    const { search, hash, state } = useLocation();
    const pathname = authorPath(publicId);
    return pathname ? <Navigate to={{ pathname, search, hash }} state={state} replace /> : <PublicProfile />;
}

export default function PublicProfilePage({ legacy = false, own = false }) {
    return legacy ? <LegacyProfileRoute /> : <PublicProfile own={own} />;
}
PublicProfilePage.propTypes = { legacy: PropTypes.bool, own: PropTypes.bool };
