import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from 'antd';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { reviewKeys } from '../../hooks/queryKeys';
import { advanceSession, currentSession } from '../../api/sessionScope';
import { updateOwnerReviewPages } from '../../components/review/reviewPageUpdates';
import { FEED_PAGE_SIZE } from '../../utils/feed';
import LegacyActivityRedirect from './MyActivity';
import PublicProfile from './PublicProfile';

const { auth, posts, config, reviews, setLike, listComments, myProfile, authorComments, updateReview, deleteReview } = vi.hoisted(() => ({
    auth: { user: null, isLoggedIn: true, authRestoring: false, isLoggingOut: false },
    posts: vi.fn(), config: vi.fn(), reviews: vi.fn(), setLike: vi.fn(), listComments: vi.fn(),
    myProfile: vi.fn(), authorComments: vi.fn(), updateReview: vi.fn(), deleteReview: vi.fn(),
}));
vi.mock('../../store/useAuthStore', () => ({
    default: Object.assign(select => select(auth), { getState: () => auth, subscribe: () => () => {} }),
}));
vi.mock('../../services/feedService', () => ({ default: { config, myPosts: posts, myProfile, authorComments } }));
vi.mock('../../services/reviewService', () => ({ default: { getMyReviews: reviews, setLike, listComments, updateReview, deleteReview } }));
vi.mock('../../components/feed/PostInteractionBar', () => ({ default: () => <div>게시물 반응 조회</div> }));
vi.mock('../../components/feed/FeedSkeleton', async importOriginal => ({ ...await importOriginal(), default: () => <div aria-label="목록을 불러오는 중" /> }));
vi.mock('../../components/review/ReviewPhotos', () => ({ default: () => null }));
vi.mock('../favorite/MyFavorites', () => ({ FavoriteListing: () => <section aria-label="찜 목록" /> }));

const storeId = 'f43f38bc-3caa-4df8-b5e3-c06e3044378f';
const owned = { id: 31, mine: true, storeId: 19, storePublicId: storeId, storeName: '테스트 가게', authorAlias: '익명 손님',
    interactions: { liked: false, likeCount: 2, commentCount: 0 },
    rating: 5, title: '내 리뷰', content: '익명으로 쓴 내 리뷰 본문', createdAt: '2026-11-01T10:30:00' };
const result = (content, totalElements = content.length) => ({ content, page: { totalElements } });
const clients = [];
function LocationProbe() {
    const location = useLocation();
    const navigate = useNavigate();
    return <><output data-testid="route" data-from={location.state?.from}>{location.pathname}{location.search}{location.hash}</output>
        <button onClick={() => navigate(-1)}>뒤로</button></>;
}
function open(entries) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    clients.push(client);
    const tree = () => <QueryClientProvider client={client}><App><MemoryRouter initialEntries={entries} initialIndex={entries.length - 1}>
        <Routes>
            <Route path="/profile" element={<PublicProfile own />} />
            <Route path="/my-activity" element={<LegacyActivityRedirect />} />
            <Route path="/my-favorites" element={<LegacyActivityRedirect legacyFavorites />} />
            <Route path="/store/:id" element={<h1>가게 상세</h1>} />
            <Route path="/" element={<h1>홈</h1>} />
        </Routes>
        <LocationProbe />
    </MemoryRouter></App></QueryClientProvider>;
    const view = render(tree());
    return { client, renderAuth: () => view.rerender(tree()) };
}
beforeEach(() => {
    auth.user = { id: 11, termsAgreed: true };
    auth.authRestoring = false;
    auth.isLoggingOut = false;
    config.mockReset().mockResolvedValue({ enabled: true });
    posts.mockReset().mockResolvedValue(result([]));
    reviews.mockReset().mockResolvedValue(result([]));
    myProfile.mockReset().mockResolvedValue({ nickname: '내 프로필', visibility: 'PUBLIC' });
    updateReview.mockReset();
    deleteReview.mockReset();
    setLike.mockReset().mockResolvedValue({ liked: true, likeCount: 3 });
    listComments.mockReset().mockResolvedValue({ content: [], totalPages: 1 });
});
afterEach(() => { clients.splice(0).forEach(client => client.clear()); });

it('내 프로필을 기다릴 때도 탭 자리를 유지하고 응답에서 허용한 활동만 열어요', async () => {
    let finish;
    myProfile.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    authorComments.mockClear();
    open(['/profile']);
    const labels = () => screen.getAllByRole('tab').map(tab => tab.textContent);
    expect(document.querySelector('.reserve-profile-tabs-skeleton .reserve-skeleton-block')).toBeInTheDocument();
    expect(document.querySelector('.reserve-route-panel-tab, [role="tab"]')).toBeNull();
    expect(document.querySelector('.reserve-feed-profile p .reserve-skeleton-text')).toBeInTheDocument();
    expect(authorComments).not.toHaveBeenCalled();
    expect(screen.getByTestId('route')).toHaveTextContent(/^\/profile$/);
    await act(async () => finish({ publicId: storeId, nickname: '테스트 계정', activityAccess: { comments: true, stores: true } }));
    await waitFor(() => expect(screen.getByRole('tab', { name: '댓글' })).not.toHaveAttribute('aria-disabled', 'true'));
    for (const tab of screen.getAllByRole('tab')) {
        await userEvent.hover(tab);
        expect(labels()).toEqual(['게시물', '댓글', '가게', '리뷰', '찜']);
    }
    expect(authorComments).not.toHaveBeenCalled();
    expect(reviews).not.toHaveBeenCalled();
});

it('공개 프로필이 없는 계정은 첫 조회 후 세 가지 활동만 표시해요', async () => {
    let finish;
    myProfile.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    open(['/profile?tab=reviews']);
    expect(document.querySelector('.reserve-profile-tabs-skeleton')).toBeInTheDocument();
    expect(screen.queryAllByRole('tab')).toHaveLength(0);
    await act(async () => finish(null));
    const tabs = await screen.findAllByRole('tab');
    expect(tabs.map(tab => tab.textContent)).toEqual(['게시물', '리뷰', '찜']);
    expect(tabs[1]).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('소개가 없어요.')).toBeVisible();
    expect(document.querySelector('.reserve-profile-tabs-skeleton')).toBeNull();
    expect(posts).not.toHaveBeenCalled();
});

it('opens an own hidden post independently of the public profile and reads only the selected tab', async () => {
    posts.mockResolvedValue(result([
        { id: 1, state: 'HIDDEN', content: '본인만 보는 게시글', mine: true },
        { id: 2, state: 'DELETED', content: '삭제된 글', mine: true },
        { id: 3, state: 'DRAFT', content: '임시저장한 글', mine: true },
        { id: 4, state: 'PUBLISHED', content: '다른 작성자 글', mine: false },
        { id: 5, state: 'PUBLISHED', content: '내 공개 게시글', mine: true,
            interactionStatus: { type: 'POST', targetId: 5, liked: false, likeCount: 1, commentCount: 0 } },
    ]));
    open(['/my-activity']);
    expect(await screen.findByText('본인만 보는 게시글')).toBeVisible();
    expect(screen.getByText('내 공개 게시글')).toBeVisible();
    expect(within(screen.getByText('내 공개 게시글').closest('article')).getByText('게시물 반응 조회')).toBeVisible();
    expect(within(screen.getByText('본인만 보는 게시글').closest('article')).queryByText('게시물 반응 조회')).toBeNull();
    expect(posts).toHaveBeenCalledWith({ page: 0, size: FEED_PAGE_SIZE, drafts: false }, expect.any(AbortSignal));
    for (const content of ['삭제된 글', '임시저장한 글', '다른 작성자 글']) expect(screen.queryByText(content)).toBeNull();
    expect(reviews).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('tab', { name: '리뷰' }));
    expect(await screen.findByText('아직 작성한 리뷰가 없어요.')).toBeVisible();
    await userEvent.click(screen.getByRole('tab', { name: '찜' }));
    expect(screen.getByRole('region', { name: '찜 목록' })).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: '뒤로' }));
    expect(screen.getByRole('tab', { name: '리뷰' })).toHaveAttribute('aria-selected', 'true');
});

it('sends a bounded own-review page and returns from a store to the same anonymous review page', async () => {
    reviews.mockResolvedValue(result([owned, { ...owned, id: 32, content: '숨김 리뷰', storeName: '숨긴 가게', moderationHidden: true },
        { ...owned, id: 33, title: '', content: '같은 가게에 다시 들렀어요.' }], FEED_PAGE_SIZE + 3));
    open(['/my-activity?tab=reviews&page=2']);
    expect(await screen.findByText(owned.content)).toBeVisible();
    expect(reviews).toHaveBeenCalledWith({ page: 1, size: FEED_PAGE_SIZE }, expect.any(AbortSignal));
    expect(config).not.toHaveBeenCalled();
    expect(posts).not.toHaveBeenCalled();
    expect(screen.getByText('관리자 숨김')).toBeVisible();
    expect(screen.queryByText(owned.storeName)).toBeNull();
    expect(screen.queryByText('숨긴 가게')).toBeNull();
    const hidden = within(screen.getByText('숨김 리뷰').closest('article'));
    expect(hidden.queryByRole('link')).toBeNull();
    expect(hidden.queryByRole('button', { name: '좋아요' })).toBeNull();
    expect(hidden.queryByRole('button', { name: '댓글 보기' })).toBeNull();
    expect(hidden.getByRole('button', { name: '리뷰 메뉴' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '가게에서 이 리뷰 보기 · 같은 가게에 다시 들렀어요.' })).toHaveAttribute('href', '/store/' + storeId + '?reviewId=33');
    const link = screen.getByRole('link', { name: '가게에서 이 리뷰 보기 · 내 리뷰' });
    expect(link).toHaveAttribute('href', '/store/' + storeId + '?reviewId=31');
    await userEvent.click(link);
    expect(screen.getByTestId('route')).toHaveTextContent('/store/' + storeId + '?reviewId=31');
    await userEvent.click(screen.getByRole('button', { name: '뒤로' }));
    expect(await screen.findByText(owned.content)).toBeVisible();
    expect(screen.getByTestId('route')).toHaveTextContent('/profile?tab=reviews&page=2');
});

it('keeps likes and comments on the card and shares the saved like with the same store review', async () => {
    reviews.mockResolvedValue(result([owned]));
    const { client } = open(['/my-activity?tab=reviews']);
    const storeKey = [...reviewKeys.byStore(owned.storeId), 'focused', owned.id];
    client.setQueryData(storeKey, { pages: [result([owned])], pageParams: [null] });
    client.setQueryData(reviewKeys.mine(99, 1), result([owned]));
    const like = await screen.findByRole('button', { name: '좋아요' });
    expect(like).toHaveTextContent('2');
    expect(listComments).not.toHaveBeenCalled();
    await userEvent.click(like);
    expect(await screen.findByRole('button', { name: '좋아요 취소' })).toHaveTextContent('3');
    expect(setLike).toHaveBeenCalledWith(owned.id, true);
    expect(client.getQueryData(storeKey).pages[0].content[0].interactions).toEqual({ liked: true, likeCount: 3, commentCount: 0 });
    expect(client.getQueryData(reviewKeys.mine(99, 1)).content[0].interactions.liked).toBe(false);
    await userEvent.click(screen.getByRole('button', { name: '댓글 보기' }));
    expect(await screen.findByText('아직 댓글이 없어요.')).toBeVisible();
    expect(listComments).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('route')).toHaveTextContent('/profile?tab=reviews');
});

it('edits an own anonymous review in place and deletes it only after the same confirmation as the store', async () => {
    const user = userEvent.setup();
    const foreign = { ...owned, id: 88, mine: false, content: '다른 사람의 리뷰' };
    let rows = [owned, foreign];
    reviews.mockImplementation(async () => result(rows));
    updateReview.mockImplementation(async (id, payload) => {
        const saved = { ...owned, ...payload };
        rows = [saved, foreign];
        return saved;
    });
    deleteReview.mockImplementation(async () => { rows = [foreign]; });
    const { client } = open(['/my-activity?tab=reviews']);
    const storeKey = [...reviewKeys.byStore(owned.storeId), 'focused', owned.id];
    client.setQueryData(storeKey, { pages: [result([owned])], pageParams: [null] });
    client.setQueryData(reviewKeys.mine(99, 1), result([owned]));
    const menu = await screen.findByRole('button', { name: '리뷰 메뉴' });
    const firstPage = reviewKeys.byStore(owned.storeId);
    client.setQueryData(firstPage, { pages: [result([owned])], pageParams: [null] });
    expect(screen.queryByText(foreign.content)).toBeNull();
    expect(myProfile).toHaveBeenCalledTimes(1);
    menu.focus();
    await user.keyboard('{ArrowDown}');
    const edit = await screen.findByRole('menuitem', { name: '리뷰 수정' });
    expect(menu).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('menuitem', { name: '리뷰 삭제' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: '리뷰 신고' })).toBeNull();
    fireEvent.click(edit);
    const form = await screen.findByRole('form', { name: '리뷰 수정' });
    const title = within(form).getByRole('textbox', { name: '리뷰 제목' });
    expect(title).toHaveFocus();
    expect(within(form).getByRole('checkbox', { name: '내 계정으로 작성' })).not.toBeChecked();
    await user.clear(title);
    await user.type(title, '수정한 익명 리뷰');
    await user.click(within(form).getByRole('button', { name: '저장' }));
    expect(await screen.findByText('수정한 익명 리뷰')).toBeVisible();
    expect(updateReview).toHaveBeenCalledExactlyOnceWith(owned.id, { rating: 5, title: '수정한 익명 리뷰', content: owned.content }, [], []);
    await waitFor(() => expect(screen.getByRole('button', { name: '리뷰 메뉴' })).toHaveFocus());
    for (const key of [firstPage, storeKey]) expect(client.getQueryData(key).pages[0].content[0].title).toBe('수정한 익명 리뷰');
    await user.click(screen.getByRole('button', { name: '리뷰 메뉴' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: '리뷰 삭제' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('같은 예약에는 리뷰를 다시 쓸 수 없어요.');
    expect(deleteReview).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: '삭제하기' }));
    expect(await screen.findByText('아직 작성한 리뷰가 없어요.')).toBeVisible();
    expect(deleteReview).toHaveBeenCalledExactlyOnceWith(owned.id);
    for (const key of [firstPage, storeKey]) expect(client.getQueryData(key).pages[0].content).toEqual([]);
    expect(client.getQueryData(reviewKeys.mine(99, 1)).content).toEqual([owned]);
    expect(screen.getByTestId('route')).toHaveTextContent('/profile?tab=reviews');
});

it.each([{ moderationHidden: true }, { storePublicId: null }])('keeps an unavailable edited review on its own account page and removes its cached public copies (%o)', async visibility => {
    const client = new QueryClient();
    clients.push(client);
    const ownKey = reviewKeys.mine(auth.user.id, 1);
    const store = reviewKeys.byStore(owned.storeId);
    const focused = [...store, 'focused', owned.id];
    client.setQueryData(ownKey, result([owned]));
    for (const key of [store, focused]) client.setQueryData(key, { pages: [result([owned])], pageParams: [null] });
    const saved = { ...owned, ...visibility, title: '본인의 수정 내용' };
    await updateOwnerReviewPages(client, owned.storeId, auth.user.id, currentSession().epoch, owned.id, saved);
    expect(client.getQueryData(ownKey).content).toEqual([saved]);
    for (const key of [store, focused]) expect(client.getQueryData(key).pages[0].content).toEqual([]);
    expect(reviews).not.toHaveBeenCalled();
});

it('rejects an open deletion confirmation for an own hidden review after the session changes', async () => {
    reviews.mockResolvedValue(result([{ ...owned, moderationHidden: true, storePublicId: null }]));
    open(['/my-activity?tab=reviews']);
    fireEvent.click(await screen.findByRole('button', { name: '리뷰 메뉴' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: '리뷰 삭제' }));
    const dialog = await screen.findByRole('dialog');
    advanceSession();
    await userEvent.click(within(dialog).getByRole('button', { name: '삭제하기' }));
    expect(deleteReview).not.toHaveBeenCalled();
    expect(updateReview).not.toHaveBeenCalled();
    expect(myProfile).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('link', { name: /이 리뷰 보기/ })).toBeNull();
});

it('preserves favorite deep links including filters and replaces the alias in history', async () => {
    open(['/', '/my-favorites?view=list&kind=stores&utm_source=guide#liked']);
    expect(await screen.findByRole('region', { name: '찜 목록' })).toBeVisible();
    expect(screen.getByTestId('route').textContent).toBe('/profile?tab=favorites&view=list&kind=stores&utm_source=guide#liked');
    expect(posts).not.toHaveBeenCalled();
    expect(reviews).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: '뒤로' }));
    expect(screen.getByRole('heading', { name: '홈' })).toBeVisible();
});

it('이전 활동 주소에서 프로필을 기다리는 동안 다른 탭을 조회하지 않고 복귀 정보를 유지해요', async () => {
    let finish;
    myProfile.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    authorComments.mockResolvedValueOnce(result([]));
    open(['/', { pathname: '/my-activity', search: '?tab=comments', hash: '#activity', state: { from: 'menu' } }]);
    await waitFor(() => expect(config).toHaveBeenCalledTimes(1));
    await act(async () => finish({ publicId: storeId, nickname: '테스트 계정', activityAccess: { comments: true } }));
    expect(await screen.findByText('공개한 댓글이 없어요.')).toBeVisible();
    expect(screen.queryByRole('tab', { name: '가게' })).toBeNull();
    expect(posts).not.toHaveBeenCalled();
    expect(authorComments).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('route')).toHaveTextContent('/profile?tab=comments#activity');
    expect(screen.getByTestId('route')).toHaveAttribute('data-from', 'menu');
    await userEvent.click(screen.getByRole('button', { name: '뒤로' }));
    expect(screen.getByRole('heading', { name: '홈' })).toBeVisible();
});

it('keeps old account data out of the next account and removes a cached review on authorization failure', async () => {
    reviews.mockResolvedValueOnce(result([owned]));
    const { client, renderAuth } = open(['/my-activity?tab=reviews']);
    expect(await screen.findByText(owned.content)).toBeVisible();
    let finish;
    reviews.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    auth.user = { id: 12, termsAgreed: true };
    renderAuth();
    expect(screen.queryByText(owned.content)).toBeNull();
    await act(async () => finish(result([{ ...owned, id: 42, content: '새 계정의 리뷰' }])));
    expect(await screen.findByText('새 계정의 리뷰')).toBeVisible();
    reviews.mockRejectedValueOnce(Object.assign(new Error('forbidden'), { status: 403 }));
    await act(async () => { await client.invalidateQueries({ queryKey: reviewKeys.mine(12, 1) }); });
    await waitFor(() => expect(screen.queryByText('새 계정의 리뷰')).toBeNull());
    expect(screen.getByRole('button', { name: '다시 불러오기' })).toBeVisible();
    auth.isLoggingOut = true;
    renderAuth();
    expect(screen.queryByText(owned.content)).toBeNull();
});

it('keeps the other account tabs available when the feed is disabled', async () => {
    config.mockResolvedValue({ enabled: false });
    open(['/my-activity']);
    expect(await screen.findByText('피드를 준비하고 있어요.')).toBeVisible();
    expect(posts).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('tab', { name: '리뷰' }));
    expect(await screen.findByText('아직 작성한 리뷰가 없어요.')).toBeVisible();
});
