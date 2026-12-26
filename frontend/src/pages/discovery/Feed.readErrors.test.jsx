import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import Feed from './Feed';
import PublicProfile from '../member/PublicProfile';
import FeedDetail from './FeedDetail';
import FeedNotifications from './FeedNotifications';

const state = vi.hoisted(() => ({ config: {}, profile: {}, list: {}, author: {}, post: {}, activities: {}, activityReads: new Map() }));
const account = vi.hoisted(() => ({ isLoggedIn: true, user: { id: 7 }, sessionRevision: 1 }));
vi.mock('@tanstack/react-query', () => ({
    useQuery: ({ queryKey: key, enabled }) => {
        if (key[1] === 'config' || key[2] === 'config') return state.config;
        if (key[1] === 'me' && key[2] === 'profile') return state.profile;
        if (key[1] === 'post') return state.post;
        if (key[1] === 'author') {
            if (key.length === 4) return state.author;
            state.activityReads.set(key[3], enabled);
            return state.activities[key[3]] ?? state.list;
        }
        if (key[0] === 'reviews' && key[1] === 'mine') {
            state.activityReads.set('reviews', enabled);
            return state.activities.reviews ?? state.list;
        }
        return state.list;
    },
    keepPreviousData: data => data,
    useQueryClient: () => ({ invalidateQueries: vi.fn() }),
    useMutation: () => ({ mutate: vi.fn(), isPending: false }),
    useInfiniteQuery: () => ({ isError: false, isFetching: false, hasNextPage: false }),
}));
vi.mock('../../store/useAuthStore', () => {
    return { default: Object.assign(selector => selector(account), {
        getState: () => account,
        subscribe: () => () => {},
    }) };
});
vi.mock('../../hooks/useDocumentTitle', () => ({ default: () => {} }));
vi.mock('../../hooks/useListRefreshAnchor', () => ({ default: () => {} }));
vi.mock('../../hooks/useGoBack', () => ({ default: () => vi.fn() }));
vi.mock('../../hooks/useMessage', () => ({ default: () => ({ message: { error: vi.fn() } }) }));
vi.mock('../../hooks/useFeedNotificationCount', () => ({ default: () => ({ visible: false }) }));
vi.mock('../../hooks/useFeedActions', () => ({ default: () => ({}) }));
vi.mock('../../services/feedService', () => ({ default: {} }));
vi.mock('../../services/feedInteractionService', () => ({ default: {} }));
vi.mock('../../components/common', async () => ({
    DataState: (await import('../../components/common/DataState')).default,
    PageContainer: ({ children, ref }) => <main ref={ref}>{children}</main>,
    PageTitle: ({ children }) => <h1>{children}</h1>,
    Avatar: () => null,
    FavoriteButton: () => null,
    Card: Object.assign(({ children }) => <div>{children}</div>, {
        Body: ({ children }) => <div>{children}</div>,
        Cover: () => null,
    }),
}));
vi.mock('../../components/common/AnimatedContent', () => ({ default: ({ children }) => children }));
vi.mock('../../components/common/IconTool', () => ({ default: ({ label, to, unavailableReason, onClick }) => to
    ? <a href={to}>{label}</a> : <button disabled={Boolean(unavailableReason)} onClick={onClick}>{label}</button> }));
vi.mock('../../components/common/Pagination', () => ({ default: () => null }));
vi.mock('../../components/feed/FeedPostCard', () => ({ default: ({ post }) => <article>{post?.title}</article> }));
vi.mock('../../components/feed/FeedSkeleton', () => ({ default: () => null, FeedPageSkeleton: () => null, FeedNotificationsPageSkeleton: () => null }));
vi.mock('../../components/feed/FeedRegionSheet', () => ({ default: () => null }));
vi.mock('../../components/feed/FeedEditor', () => ({ default: () => null }));
vi.mock('../../components/feed/FeedComments', () => ({ default: () => null }));

const query = (data, error = null) => ({ data, error, isError: Boolean(error), isPending: false, isSuccess: !error,
    isFetching: false, refetch: vi.fn().mockResolvedValue({}) });
const offline = { code: 'ERR_NETWORK' };
const publicId = '11111111-1111-1111-1111-111111111111';
const show = (element, path = '/feed', route = '/feed') => render(<MemoryRouter initialEntries={[path]}>
    <Routes><Route path={route} element={element} /></Routes>
</MemoryRouter>);

beforeEach(() => {
    Object.assign(account, { isLoggedIn: true, user: { id: 7 } });
    state.config = query({ enabled: true, notificationsEnabled: true });
    state.profile = query({ publicId });
    state.author = query({ publicId, nickname: '합성 작성자' });
    state.list = query({ content: [{ id: 3, title: '합성 게시물', state: 'PUBLISHED' }], totalElements: 1 });
    state.post = query({ id: 3, title: '합성 게시물', state: 'PUBLISHED' });
    state.activities = {};
    state.activityReads.clear();
});

it('sends legacy feed draft links to the same page in the unified draft workspace', () => {
    function DraftDestination() {
        const { search } = useLocation();
        return <output>{search}</output>;
    }
    render(<MemoryRouter initialEntries={['/feed?view=drafts&page=2']}><Routes>
        <Route path="/feed" element={<Feed />} />
        <Route path="/drafts" element={<DraftDestination />} />
    </Routes></MemoryRouter>);
    expect(screen.getByText('?tab=posts&page=2&view=list')).toBeInTheDocument();
});

it.each([
    ['/feed', <Feed />, '피드 필터', '인기순', 'popular'],
    ['/feed/notifications', <FeedNotifications />, '피드 알림 필터', '안 읽은 알림', 'unread'],
])('%s 필터를 적용하면 첫 페이지로 이동하고 나머지 주소 조건은 유지해요', async (path, element, label, choice, view) => {
    function RouteProbe() {
        return <output data-testid="feed-route">{useLocation().search}</output>;
    }
    const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    state.list = query({ content: [], totalElements: 75 });
    show(<>{element}<RouteProbe /></>, path + '?view=all&page=2&utm_source=keep', path);
    const params = () => new URLSearchParams(screen.getByTestId('feed-route').textContent);
    fireEvent.click(screen.getByRole('button', { name: label }));
    fireEvent.click(await screen.findByRole('radio', { name: choice }));
    expect(params().get('view')).toBe('all');
    expect(params().get('page')).toBe('2');
    fireEvent.click(screen.getByRole('button', { name: '적용' }));
    expect(params().get('view')).toBe(view);
    expect(params().get('page')).toBe('1');
    expect(params().get('utm_source')).toBe('keep');
    if (path === '/feed') expect(scroll).toHaveBeenCalledWith({ top: 0, left: 0, behavior: 'instant' });
    scroll.mockRestore();
});

it.each(['관심 가게', '내 게시물'])('비로그인 상태에서 %s 필터를 적용하면 로그인 안내를 표시해요', async choice => {
    Object.assign(account, { isLoggedIn: false, user: null });
    const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    try {
        show(<Feed />);
        fireEvent.click(screen.getByRole('button', { name: '피드 필터' }));
        fireEvent.click(await screen.findByRole('radio', { name: choice }));
        fireEvent.click(screen.getByRole('button', { name: '적용' }));
        expect(screen.getByText('로그인하면 이용할 수 있어요.')).toBeInTheDocument();
        expect(screen.getByRole('link', { name: '로그인' })).toHaveAttribute('href', '/login');
        expect(screen.queryByText('합성 게시물')).toBeNull();
    } finally {
        scroll.mockRestore();
    }
});

describe('feed read failure ownership', () => {
    it.each([
        ['feed', <Feed />, '/feed', '/feed'],
        ['detail', <FeedDetail />, '/feed/posts/00000000-0000-4000-8000-000000000003', '/feed/posts/:id'],
        ['notifications', <FeedNotifications />, '/feed/notifications', '/feed/notifications'],
    ])('retries only policy after %s is disabled even with stale denied content', async (_kind, element, path, route) => {
        state.config = query({ enabled: false, notificationsEnabled: false }, offline);
        for (const key of ['list', 'post', 'author', 'profile']) state[key] = query(state[key].data, { status: 403 });
        show(element, path, route);
        expect(screen.getAllByRole('alert')).toHaveLength(1);
        await act(async () => fireEvent.click(screen.getByRole('button', { name: '다시 불러오기' })));
        expect(state.config.refetch).toHaveBeenCalledOnce();
        for (const key of ['list', 'post', 'author', 'profile']) expect(state[key].refetch).not.toHaveBeenCalled();
        expect(screen.queryByRole('article')).not.toBeInTheDocument();
    });
    it.each([
        [<PublicProfile />, `/feed/authors/${publicId}`, '/feed/authors/:publicId'],
        [<FeedDetail />, '/feed/posts/00000000-0000-4000-8000-000000000003', '/feed/posts/:id'],
    ].flatMap(row => [offline, { status: 403 }].map(error => [...row, error])))('shows a profile-only failure beside usable primary content without repeating successful reads', async (element, path, route, error) => {
        state.profile = query(undefined, error);
        show(element, path, route);
        expect(screen.getAllByRole('alert')).toHaveLength(1);
        expect(screen.getByRole('alert')).toHaveTextContent('프로필을 불러오지 못했어요.');
        expect(screen.getByRole('article')).toHaveTextContent('합성 게시물');
        await act(async () => fireEvent.click(screen.getByRole('button', { name: '다시 불러오기' })));
        expect(state.profile.refetch).toHaveBeenCalledOnce();
        for (const key of ['config', 'list', 'post', 'author']) expect(state[key].refetch).not.toHaveBeenCalled();
    });
    it('does not retry author posts until the failed author has been recovered', async () => {
        state.config = query(state.config.data, offline);
        state.author = query(undefined, offline);
        state.profile = query({ publicId: '22222222-2222-4222-8222-222222222222' });
        state.list = query(state.list.data, offline);
        show(<PublicProfile />, `/feed/authors/${publicId}`, '/feed/authors/:publicId');
        expect(screen.getAllByRole('alert')).toHaveLength(1);
        await act(async () => fireEvent.click(screen.getByRole('button', { name: '다시 불러오기' })));
        expect(state.author.refetch).toHaveBeenCalledOnce();
        expect(state.config.refetch).toHaveBeenCalledOnce();
        expect(state.list.refetch).not.toHaveBeenCalled();
    });
    it.each([
        ['feed', <Feed />, '/feed', '/feed'],
        ['detail', <FeedDetail />, '/feed/posts/00000000-0000-4000-8000-000000000003', '/feed/posts/:id'],
        ['notifications', <FeedNotifications />, '/feed/notifications', '/feed/notifications'],
    ])('does not show inactive cached read failures after %s is disabled', (_kind, element, path, route) => {
        state.config = query({ enabled: false, notificationsEnabled: false });
        for (const key of ['list', 'post', 'author', 'profile']) state[key] = query(state[key].data, offline);
        show(element, path, route);
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        expect(screen.queryByRole('article')).not.toBeInTheDocument();
    });
    it('shows one blocking post error for the three simultaneous failures and retries all failed reads', async () => {
        state.config = query({ enabled: true }, offline);
        state.profile = query({ publicId }, offline);
        state.list = query(undefined, offline);
        show(<Feed />);
        expect(screen.getAllByRole('alert')).toHaveLength(1);
        expect(screen.getByRole('alert')).toHaveTextContent('게시물을 불러오지 못했어요.');
        expect(screen.getByRole('alert')).toHaveTextContent('서버에 연결할 수 없어요.');
        expect(screen.queryByText('프로필을 갱신하지 못했어요.')).not.toBeInTheDocument();
        await act(async () => fireEvent.click(screen.getByRole('button', { name: '다시 불러오기' })));
        for (const read of [state.config, state.profile, state.list]) expect(read.refetch).toHaveBeenCalledOnce();
    });

    it('switches between the same profile’s activities and uses public content links', () => {
        const post = '304295c2-3970-4bdc-a889-991f6d2a57a8';
        const comment = '6b2ce140-01c0-4d39-8b96-acd6da0e3c00';
        state.author.data = { ...state.author.data, activityAvailable: true, mine: false };
        state.activities.comments = query({ content: [{ postPublicId: post, commentPublicId: comment, content: '공개 댓글' }] });
        state.activities.reviews = query({ content: [{ id: 50, storePublicId: post, storeName: '합성 가게', rating: 5, title: '공개 리뷰' }] });
        show(<PublicProfile />, `/profile/${publicId}`, '/profile/:publicId');
        expect(screen.getByText('합성 게시물')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('tab', { name: '댓글', exact: true }));
        expect(screen.getByRole('tab', { name: '댓글', selected: true })).toBeInTheDocument();
        expect(screen.getByRole('link', { name: '댓글 보기' })).toHaveAttribute('href', expect.stringContaining(comment));
        expect(screen.queryByText('합성 게시물')).toBeNull();
        fireEvent.click(screen.getByRole('tab', { name: '리뷰', exact: true }));
        expect(screen.getByRole('tab', { name: '리뷰', selected: true })).toBeInTheDocument();
        expect(screen.getByText('공개 리뷰')).toBeInTheDocument();
        expect(screen.getByRole('link', { name: '가게에서 이 리뷰 보기 · 공개 리뷰' })).toHaveAttribute('href', '/store/' + post + '?reviewId=50');
        expect(screen.queryByText('공개 댓글')).toBeNull();
    });

    it('shows a fallback on a readable profile with an empty bio', () => {
        state.author.data = { ...state.author.data, bio: '   ' };
        show(<PublicProfile />, `/profile/${publicId}`, '/profile/:publicId');
        expect(screen.getByText('소개가 없어요.')).toBeInTheDocument();
    });

    it('keeps the store and review tabs available when the feed is disabled', () => {
        const storePublicId = '304295c2-3970-4bdc-a889-991f6d2a57a8';
        state.config = query({ enabled: false });
        state.author.data = { ...state.author.data, activityAvailable: true, mine: false };
        state.activities.stores = query({ content: [{ publicId: storePublicId, name: '합성 가게', category: '카페' }] });
        show(<PublicProfile />, `/profile/${publicId}?tab=stores`, '/profile/:publicId');
        expect(screen.getByRole('link', { name: '합성 가게 상세 보기' })).toHaveAttribute('href', '/store/' + storePublicId);
        expect(screen.getAllByRole('tab').map(tab => tab.textContent)).toEqual(['가게', '리뷰']);
        expect(state.activityReads.get('posts')).not.toBe(true);
    });

    it('shows all tabs for a legacy profile while keeping unshared activities out of reads and rendering', () => {
        state.author.data = { ...state.author.data, activityAvailable: false, mine: false };
        state.activities.reviews = query({ content: [{ id: 45, title: '기존 캐시 리뷰' }] });
        show(<PublicProfile />, `/profile/${publicId}`, '/profile/:publicId');
        expect(screen.getAllByRole('tab').map(tab => tab.textContent)).toEqual(['게시물', '댓글', '가게', '리뷰']);
        expect(screen.getByText('합성 게시물')).toBeInTheDocument();

        fireEvent.click(screen.getByRole('tab', { name: '리뷰' }));
        expect(screen.getByText('리뷰 목록을 아직 공개하지 않았어요.')).toBeInTheDocument();
        expect(state.activityReads.get('reviews')).toBe(false);
        expect(screen.queryByText('기존 캐시 리뷰')).not.toBeInTheDocument();

        fireEvent.click(screen.getByRole('tab', { name: '댓글' }));
        expect(screen.getByText('댓글 목록을 아직 공개하지 않았어요.')).toBeInTheDocument();
        expect(state.activityReads.get('comments')).toBe(false);
    });

    it('lets a legacy profile owner open their activity and see where to set its audience', () => {
        state.author.data = { ...state.author.data, activityAvailable: true, mine: true, visibility: null };
        state.activities.reviews = query({ content: [] });
        show(<PublicProfile />, `/profile/${publicId}?tab=reviews`, '/profile/:publicId');
        expect(screen.getByRole('tab', { name: '리뷰', selected: true })).toBeInTheDocument();
        expect(state.activityReads.get('reviews')).toBe(true);
        expect(screen.getByText('아직 작성한 리뷰가 없어요.')).toBeInTheDocument();
        expect(screen.getByText('가게·댓글·리뷰의 공개 범위는 프로필 수정에서 정할 수 있어요.')).toBeInTheDocument();
    });

    it('hides cached profile activity and controls when the policy denies access', () => {
        state.config = query(state.config.data, { status: 403 });
        state.author = query({ ...state.author.data, canMessage: true, activityAvailable: true });
        show(<PublicProfile />, '/profile/' + publicId, '/profile/:publicId');
        expect(screen.getByText('활동을 불러오지 못했어요.')).toBeInTheDocument();
        expect(screen.queryByText('합성 게시물')).toBeNull();
        expect(screen.queryByText('합성 작성자')).toBeNull();
        expect(screen.queryByRole('button', { name: '메시지 보내기' })).toBeNull();
    });

    it('hides cached headers and activities when the profile audience no longer allows the viewer', () => {
        state.author = query({ ...state.author.data, activityAvailable: true }, { status: 404 });
        show(<PublicProfile />, `/profile/${publicId}?tab=reviews`, '/profile/:publicId');
        expect(screen.queryByText('합성 작성자')).toBeNull();
        expect(screen.queryByRole('tab')).toBeNull();
        expect(screen.getByText('프로필을 불러올 수 없어요.')).toBeInTheDocument();
    });

    it('keeps cached posts with one compact refresh failure', () => {
        state.config = query(state.config.data, offline);
        state.profile = query(state.profile.data, offline);
        state.list = query(state.list.data, offline);
        show(<Feed />);
        expect(screen.getAllByRole('alert')).toHaveLength(1);
        expect(screen.getByRole('alert')).toHaveClass('reserve-data-state--compact');
        expect(screen.getByRole('article')).toHaveTextContent('합성 게시물');
    });

    it('retains a profile-only failure beside usable posts and blocks writing until it is recovered', async () => {
        state.profile = query(undefined, offline);
        show(<Feed />);
        expect(screen.getAllByRole('alert')).toHaveLength(1);
        expect(screen.getByRole('alert')).toHaveTextContent('프로필을 불러오지 못했어요.');
        expect(screen.getByRole('article')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: '새 글 작성' })).toBeDisabled();
        await act(async () => fireEvent.click(screen.getByRole('button', { name: '다시 불러오기' })));
        expect(state.profile.refetch).toHaveBeenCalledOnce();
        expect(state.list.refetch).not.toHaveBeenCalled();
        expect(state.config.refetch).not.toHaveBeenCalled();
    });

    it.each([401, 403])('hides stale posts after HTTP %s without an extra profile alert', status => {
        state.profile = query(state.profile.data, offline);
        state.list = query(state.list.data, { status });
        show(<Feed />);
        expect(screen.getAllByRole('alert')).toHaveLength(1);
        expect(screen.queryByRole('article')).not.toBeInTheDocument();
    });

    it.each([
        ['author', <PublicProfile />, `/feed/authors/${publicId}`, '/feed/authors/:publicId'],
        ['detail', <FeedDetail />, '/feed/posts/00000000-0000-4000-8000-000000000003', '/feed/posts/:id'],
        ['notifications', <FeedNotifications />, '/feed/notifications', '/feed/notifications'],
    ])('suppresses a cached config failure beside a blocking %s failure', (kind, element, path, route) => {
        state.config = query(state.config.data, offline);
        if (kind === 'detail') state.post = query(undefined, offline);
        else state.list = query(undefined, offline);
        show(element, path, route);
        expect(screen.getAllByRole('alert')).toHaveLength(1);
        expect(screen.getByRole('alert')).toHaveTextContent('서버에 연결할 수 없어요.');
    });
});
