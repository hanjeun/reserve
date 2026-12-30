import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import Pagination from '../../components/common/Pagination';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { DataState } from '../../components/common';
import ListFilter from '../../components/common/ListFilter';
import FeedPostCard from '../../components/feed/FeedPostCard';
import FeedModalLoading from '../../components/feed/FeedModalLoading';
import FeedEditor from '../../components/feed/FeedEditor';
import IconTool from '../../components/common/IconTool';
import AnimatedContent from '../../components/common/AnimatedContent';
import InterfaceIcon from '../../components/common/InterfaceIcon';
import { BellOutlined } from '../../components/common/icons';
import useFeedNotificationCount from '../../hooks/useFeedNotificationCount';
import FeedRegionSheet from '../../components/feed/FeedRegionSheet';
import { formatRegionLabel } from '../../constants/regions';
import FeedSkeleton, { FeedPageSkeleton } from '../../components/feed/FeedSkeleton';
import useAuthStore from '../../store/useAuthStore';
import useDocumentTitle from '../../hooks/useDocumentTitle';
import useFeedActions from '../../hooks/useFeedActions';
import { feedKeys, useFeedConfig, useFeedProfile } from '../../hooks/feedQueries';
import feedService from '../../services/feedService';
import { FEED_DIRECTORY_VIEWS as views, FEED_PAGE_SIZE, feedPage, feedTotal, feedRegion } from '../../utils/feed';
import { saveRedirect } from '../../utils/redirect';
import useListQueryNormalization, { useListSearchParams } from '../../hooks/useListQueryNormalization';
import useListRefreshAnchor from '../../hooks/useListRefreshAnchor';
import { httpStatusOf } from '../../utils/listErrorMessage';
import { isBlockingListReadError, refetchFailedReads } from '../../hooks/liveUpdateQueries';
import { draftPath } from '../drafts/draftWorkspace';

const FeedReportModal = lazy(() => import('../../components/feed/FeedReportModal'));

export default function Feed() {
    const [params] = useSearchParams();
    if (params.get('view') === 'drafts') return <Navigate to={draftPath('posts', feedPage(params.get('page')))} replace />;
    return <FeedDirectory />;
}

function FeedDirectory() {
    useDocumentTitle('피드', 'RESERVE 회원이 나누는 글과 사진을 만나보세요.');
    const user = useAuthStore(state => state.user);
    const [params, setParams] = useListSearchParams();
    const navigate = useNavigate();
    useListQueryNormalization(params);
    const view = views.some(item => item.value === params.get('view')) ? params.get('view') : 'all';
    const page = feedPage(params.get('page'));
    const region = feedRegion(params.get('region'));
    const config = useFeedConfig();
    const enabled = config.data?.enabled === true;
    const profile = useFeedProfile(enabled && Boolean(user));
    const notificationCount = useFeedNotificationCount();
    const [composer, setComposer] = useState(null);
    const [mountedModals, setMountedModals] = useState({ compose: false, report: false });
    const mountModal = kind => setMountedModals(current => current[kind] ? current : { ...current, [kind]: true });
    const [reportId, setReportId] = useState(null);
    const [regionOpen, setRegionOpen] = useState(false);
    const { onDelete, onShare, requestReport } = useFeedActions();
    const ownView = view === 'mine';
    const requiresLogin = ownView || view === 'favorites';
    const listParams = { page: page - 1, size: FEED_PAGE_SIZE,
        ...(ownView ? { drafts: false } : { region: region || undefined, favoriteOnly: view === 'favorites',
            sort: view === 'popular' ? 'popular' : 'latest' }) };
    const list = useQuery({ queryKey: ownView ? feedKeys.mine(listParams) : feedKeys.list(listParams),
        queryFn: ({ signal }) => ownView ? feedService.myPosts(listParams, signal) : feedService.list(listParams, signal),
        enabled: enabled && (!requiresLogin || Boolean(user)), staleTime: 30_000, placeholderData: keepPreviousData });
    const listRef = useRef(null);
    const listEnabled = enabled && (!requiresLogin || Boolean(user));
    const unavailable = [config, ...(listEnabled ? [list] : [])].some(query => [401, 403].includes(httpStatusOf(query.error)));
    const posts = (list.data?.content || []).filter(post => post.state !== 'DELETED');
    const blockingError = listEnabled && isBlockingListReadError(list.error, posts);
    const blockingFailure = config.isError && (!config.data || unavailable) || enabled && blockingError;
    const backgroundFailure = !blockingFailure && [...(enabled && (!requiresLogin || user) ? [list] : []), config].find(query => query.isError && query.data !== undefined);
    const profileFailure = !blockingFailure && !backgroundFailure && enabled && user && profile.isError;
    const reads = [config, ...(enabled && (!requiresLogin || user) ? [list] : []), ...(enabled && user ? [profile] : [])];
    const retryReads = () => refetchFailedReads(reads);
    const retrying = reads.some(query => query.isFetching);
    useListRefreshAnchor(listRef, `${view}:${region || ''}:${page}`, list.isFetching && !list.isPlaceholderData, unavailable ? null : list.data);
    const totalPages = Math.max(1, Math.ceil(feedTotal(list.data) / FEED_PAGE_SIZE));
    useEffect(() => {
        if (!list.isSuccess || list.isFetching || list.isPlaceholderData || page <= totalPages) return;
        setParams(previous => {
            if (previous.get('page') !== params.get('page')) return previous;
            const next = new URLSearchParams(previous);
            next.set('page', String(totalPages));
            return next;
        }, { replace: true });
    }, [list.isSuccess, list.isFetching, list.isPlaceholderData, page, totalPages, params, setParams]);
    const loginFrom = { pathname: '/feed', search: params.size ? `?${params}` : '' };
    const rememberLogin = () => saveRedirect(`${loginFrom.pathname}${loginFrom.search}`);
    const setFilter = (key, value) => {
        const next = new URLSearchParams(params);
        if (value == null) next.delete(key); else next.set(key, key === 'region' ? value || 'all' : value);
        next.set('page', '1');
        setParams(next);
        window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    };
    const write = () => { mountModal('compose'); setComposer({ post: null }); };
    const renderList = () => {
        if (config.isPending && !config.data) return <FeedSkeleton />;
        if (config.isError && (!config.data || [401, 403].includes(httpStatusOf(config.error)))) return <DataState state="error" title="피드 상태를 불러오지 못했어요." error={config.error} onRetry={retryReads} retrying={retrying} />;
        if (!enabled) return <DataState state="empty" kind="feed" title="피드를 준비하고 있어요." description="글·사진을 나눌 수 있도록 준비 중이에요." />;
        if (requiresLogin && !user) return <DataState state="empty" title="로그인하면 이용할 수 있어요." action={<Link to="/login" state={{ from: loginFrom }} onClick={rememberLogin}>로그인</Link>} />;
        if (list.isPending && !list.data) return <FeedSkeleton />;
        if (blockingError || list.isError && unavailable) return <DataState state="error" title="게시물을 불러오지 못했어요." error={list.error} onRetry={retryReads} retrying={retrying} />;
        if (!posts.length) return <DataState state="empty" kind="feed" title={!ownView && region ? '이 지역에 게시된 글이 없어요.' : '아직 게시물이 없어요.'}
            description={view === 'favorites' ? '찜한 가게가 연결된 게시물을 모아 보여줘요.' : undefined} />;
        return <div className="reserve-feed-list" aria-busy={list.isFetching}>
            {posts.map(post => <FeedPostCard key={post.id} post={post} pageUpdatedAt={ownView ? list.dataUpdatedAt : undefined}
                listItemId={`post:${post.id}`} onEdit={item => { mountModal('compose'); setComposer({ post: item }); }}
                onDelete={onDelete} onShare={onShare} onReport={item => requestReport(item, id => { mountModal('report'); setReportId(id); })} />)}
        </div>;
    };
    // 목록 재조회 중에도 열린 작성기를 유지한다.
    if (!composer && !reportId && (!config.data && config.isPending || enabled && (!requiresLogin || user) && !list.data && list.isPending)) {
        return <FeedPageSkeleton view={view} enabled={enabled || config.isPending} signedIn={Boolean(user)} notificationsEnabled={notificationCount.visible} />;
    }
    return <section ref={listRef} className="reserve-benefits-page reserve-feed-page reserve-feed-directory" aria-label="피드">
        {enabled && <div className="reserve-feed-directory-tools" data-discovery-swipe-ignore="true">
            <div className="reserve-feed-write-tools">
                {user ? <><IconTool label="새 글 작성" icon={<InterfaceIcon name="compose" />} onClick={write}
                    unavailableReason={profile.isError && (profile.data === undefined || [401, 403].includes(httpStatusOf(profile.error))) ? '프로필을 다시 불러온 뒤 작성해주세요.' : ''} />
                    <IconTool label="피드 임시보관함" icon={<InterfaceIcon name="folder" />} to={draftPath('posts')} />
                    {notificationCount.visible && <IconTool label={`피드 알림${notificationCount.pending ? ' 확인 중' : notificationCount.data?.unread ? `, 안 읽은 알림 ${notificationCount.data.unread}개` : ''}`}
                        disabled={!notificationCount.enabled} to="/feed/notifications"
                        icon={<span className="reserve-feed-notification-icon"><BellOutlined />{notificationCount.data?.unread > 0 && <span className="reserve-feed-notification-badge" aria-hidden="true">{Math.min(99, notificationCount.data.unread)}{notificationCount.data.unread > 99 ? '+' : ''}</span>}</span>} />}</>
                    : <IconTool label="로그인하고 글쓰기" icon={<InterfaceIcon name="compose" />} to="/login" onClick={rememberLogin} />}
            </div>
            <div className="reserve-feed-column-tools">
            {!ownView && <IconTool label={`피드 지역 선택, ${region ? formatRegionLabel(region) : '전체 피드'}`}
                kind="navigation" tooltip icon={<InterfaceIcon name="map" />} active={Boolean(region)} expanded={regionOpen} onClick={() => setRegionOpen(true)} />}
            <ListFilter label="피드 필터" selects={[{ key: 'view', ariaLabel: '피드 보기', value: view, options: views,
                onChange: value => setFilter('view', value) }]} />
            </div>
        </div>}
        {profileFailure && <DataState compact state="error" title={profile.data === undefined ? '프로필을 불러오지 못했어요.' : '프로필을 갱신하지 못했어요.'} error={profile.error} onRetry={retryReads} retrying={retrying} />}
        {!unavailable && backgroundFailure && <DataState compact state="error" title="피드를 갱신하지 못했어요." error={backgroundFailure.error} onRetry={retryReads} retrying={retrying} />}
        <AnimatedContent className="reserve-feed-content" motionKey={`${view}:${region || ''}:${page}`} ready={!list.isPlaceholderData && !list.isPending}>{renderList()}</AnimatedContent>
        {enabled && !unavailable && !blockingError && list.data && (!requiresLogin || user) && feedTotal(list.data) > FEED_PAGE_SIZE && <nav className="reserve-feed-pagination" aria-label="피드 페이지">
            <Pagination current={page} total={feedTotal(list.data)} pageSize={FEED_PAGE_SIZE} showSizeChanger={false}
                onChange={value => { const next = new URLSearchParams(params); next.set('page', String(value)); setParams(next); window.scrollTo({ top: 0, left: 0, behavior: 'instant' }); }} />
        </nav>}
        <FeedRegionSheet open={regionOpen && !ownView && enabled} value={region || ''} onClose={() => setRegionOpen(false)}
            onApply={value => { setFilter('region', value); setRegionOpen(false); }} />
        {mountedModals.compose && user && enabled && !unavailable && <FeedEditor open={Boolean(composer)}
            post={composer?.post} config={config.data}
            onClose={() => setComposer(null)} onSaved={(saved, draft) => {
                setComposer(null);
                if (draft) navigate(draftPath('posts'));
            }} />}
        <Suspense fallback={<FeedModalLoading kind="report" open={Boolean(reportId)} onClose={() => setReportId(null)} />}>
            {mountedModals.report && <FeedReportModal postId={reportId} onClose={() => setReportId(null)} />}
        </Suspense>
    </section>;
}
