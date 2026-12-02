import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { reviewKeys } from '../../hooks/queryKeys';
import { FEED_PAGE_SIZE } from '../../utils/feed';
import MyActivity from './MyActivity';

const { auth, posts, config, reviews } = vi.hoisted(() => ({
    auth: { user: null, authRestoring: false, isLoggingOut: false },
    posts: vi.fn(), config: vi.fn(), reviews: vi.fn(),
}));
vi.mock('../../store/useAuthStore', () => ({
    default: Object.assign(select => select(auth), { getState: () => auth, subscribe: () => () => {} }),
}));
vi.mock('../../services/feedService', () => ({ default: { config, myPosts: posts } }));
vi.mock('../../services/reviewService', () => ({ default: { getMyReviews: reviews } }));
vi.mock('../../components/feed/PostInteractionBar', () => ({ default: () => <div>게시물 반응 조회</div> }));
vi.mock('../../components/feed/FeedSkeleton', () => ({ default: () => <div aria-label="목록을 불러오는 중" /> }));
vi.mock('../../components/review/ReviewPhotos', () => ({ default: () => null }));
vi.mock('../favorite/MyFavorites', () => ({ FavoriteListing: () => <section aria-label="찜 목록" /> }));

const storeId = 'f43f38bc-3caa-4df8-b5e3-c06e3044378f';
const owned = { id: 31, mine: true, storePublicId: storeId, storeName: '테스트 가게', authorAlias: '익명 손님',
    rating: 5, title: '내 리뷰', content: '익명으로 쓴 내 리뷰 본문', createdAt: '2026-11-01T10:30:00' };
const result = (content, totalElements = content.length) => ({ content, page: { totalElements } });
const clients = [];
function LocationProbe() {
    const location = useLocation();
    const navigate = useNavigate();
    return <><output data-testid="route">{location.pathname}{location.search}{location.hash}</output>
        <output data-testid="selected-review">{location.state?.openReviewId}</output>
        <button onClick={() => navigate(-1)}>뒤로</button></>;
}
function open(entries) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    clients.push(client);
    const tree = () => <QueryClientProvider client={client}><MemoryRouter initialEntries={entries} initialIndex={entries.length - 1}>
        <Routes>
            <Route path="/my-activity" element={<MyActivity />} />
            <Route path="/my-favorites" element={<MyActivity legacyFavorites />} />
            <Route path="/store/:id" element={<h1>가게 상세</h1>} />
            <Route path="/" element={<h1>홈</h1>} />
        </Routes>
        <LocationProbe />
    </MemoryRouter></QueryClientProvider>;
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
});
afterEach(() => { clients.splice(0).forEach(client => client.clear()); });

it('opens an own hidden post independently of the public profile and reads only the selected tab', async () => {
    posts.mockResolvedValue(result([
        { id: 1, state: 'HIDDEN', content: '본인만 보는 게시글', mine: true },
        { id: 2, state: 'DELETED', content: '삭제된 글', mine: true },
        { id: 3, state: 'DRAFT', content: '임시저장한 글', mine: true },
        { id: 4, state: 'PUBLISHED', content: '다른 작성자 글', mine: false },
        { id: 5, state: 'PUBLISHED', content: '내 공개 게시글', mine: true },
    ]));
    open(['/my-activity']);
    expect(await screen.findByText('본인만 보는 게시글')).toBeVisible();
    expect(screen.getByText('내 공개 게시글')).toBeVisible();
    expect(screen.queryByText('게시물 반응 조회')).toBeNull();
    expect(posts).toHaveBeenCalledWith({ page: 0, size: FEED_PAGE_SIZE, drafts: false }, expect.any(AbortSignal));
    for (const content of ['삭제된 글', '임시저장한 글', '다른 작성자 글']) expect(screen.queryByText(content)).toBeNull();
    expect(reviews).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('radio', { name: '내 리뷰' }));
    expect(await screen.findByText('아직 작성한 리뷰가 없어요.')).toBeVisible();
    await userEvent.click(screen.getByRole('radio', { name: '찜' }));
    expect(screen.getByRole('region', { name: '찜 목록' })).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: '뒤로' }));
    expect(screen.getByRole('radio', { name: '내 리뷰' })).toBeChecked();
});

it('sends a bounded own-review page and returns from a store to the same anonymous review page', async () => {
    reviews.mockResolvedValue(result([owned, { ...owned, id: 32, content: '숨김 리뷰', storeName: '숨긴 가게', moderationHidden: true }], FEED_PAGE_SIZE + 2));
    open(['/my-activity?tab=reviews&page=2']);
    expect(await screen.findByText(owned.content)).toBeVisible();
    expect(reviews).toHaveBeenCalledWith({ page: 1, size: FEED_PAGE_SIZE }, expect.any(AbortSignal));
    expect(config).not.toHaveBeenCalled();
    expect(posts).not.toHaveBeenCalled();
    expect(screen.getByText('관리자 숨김')).toBeVisible();
    expect(screen.queryByRole('link', { name: '숨긴 가게' })).toBeNull();
    await userEvent.click(screen.getByRole('link', { name: owned.storeName }));
    expect(screen.getByTestId('selected-review')).toHaveTextContent(String(owned.id));
    await userEvent.click(screen.getByRole('button', { name: '뒤로' }));
    expect(await screen.findByText(owned.content)).toBeVisible();
    expect(screen.getByTestId('route')).toHaveTextContent('/my-activity?tab=reviews&page=2');
});

it('preserves favorite deep links including filters and replaces the alias in history', async () => {
    open(['/', '/my-favorites?view=list&kind=stores&utm_source=guide#liked']);
    expect(await screen.findByRole('region', { name: '찜 목록' })).toBeVisible();
    expect(screen.getByTestId('route')).toHaveTextContent('/my-activity?view=list&kind=stores&utm_source=guide&tab=favorites#liked');
    expect(posts).not.toHaveBeenCalled();
    expect(reviews).not.toHaveBeenCalled();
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
    await userEvent.click(screen.getByRole('radio', { name: '내 리뷰' }));
    expect(await screen.findByText('아직 작성한 리뷰가 없어요.')).toBeVisible();
});
