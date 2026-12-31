import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import PublicProfile from './PublicProfile';
import { finishModalClose } from '../../test/finishModalClose';
import chatService from '../../services/chatService';
import useMessengerStore from '../../store/useMessengerStore';
import { advanceSession } from '../../api/sessionScope';
import FavoriteProfiles, { ProfileHeart } from '../../components/feed/ProfileFavorites';
import { interactionKeys } from '../../hooks/feedInteractionQueries';
import feedService from '../../services/feedService';
import useAuthStore from '../../store/useAuthStore';

vi.mock('../../services/chatService', () => ({ default: { openDirectProfile: vi.fn() } }));
vi.mock('../../hooks/useFeedActions', () => ({ default: () => ({}) }));
vi.mock('../../services/feedService', () => ({ default: {
    author: vi.fn(), authorComments: vi.fn(), authorStores: vi.fn(), authorReviews: vi.fn(), config: vi.fn(),
    favoriteProfiles: vi.fn(), profileFavorite: vi.fn(), setProfileFavorite: vi.fn(),
} }));

const initialAuth = useAuthStore.getInitialState();
afterEach(() => useAuthStore.setState(initialAuth, true));

it('recovers a failed profile heart lookup and sends each desired state after a click', async () => {
    const publicId = '00000000-0000-4000-8000-000000000007';
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(interactionKeys.config(), { enabled: true });
    feedService.profileFavorite.mockRejectedValueOnce(new Error('temporary')).mockResolvedValue(false);
    feedService.setProfileFavorite.mockImplementation(async (_id, liked) => liked);
    const { unmount } = render(<QueryClientProvider client={client}>
        <MemoryRouter><ProfileHeart publicId={publicId} /></MemoryRouter>
    </QueryClientProvider>);
    try {
        fireEvent.click(await screen.findByRole('button', { name: '프로필 좋아요 상태 다시 확인' }));
        fireEvent.click(await screen.findByRole('button', { name: '프로필 좋아요' }));
        fireEvent.click(await screen.findByRole('button', { name: '프로필 좋아요 취소' }));
        expect(await screen.findByRole('button', { name: '프로필 좋아요' })).toBeEnabled();
        expect(feedService.setProfileFavorite.mock.calls.map(([id, liked]) => [id, liked]))
            .toEqual([[publicId, true], [publicId, false]]);
    } finally {
        unmount();
        client.clear();
    }
});

it('keeps the public list readable and stops showing member-only comments when the viewer signs out', async () => {
    const publicId = '00000000-0000-4000-8000-000000000005';
    useAuthStore.setState({ isLoggedIn: true, user: { id: 11 }, sessionRevision: 1 });
    feedService.config.mockResolvedValue({ enabled: true });
    feedService.author.mockImplementation(async () => ({ nickname: '예시 프로필', mine: false,
        activityAccess: { comments: useAuthStore.getState().isLoggedIn, stores: true, posts: false, reviews: false },
    }));
    feedService.authorComments.mockResolvedValue({ content: [{ commentPublicId: publicId, postPublicId: publicId,
        content: '회원에게만 표시되는 예시 댓글', createdAt: '2026-11-27T02:00:00Z' }] });
    feedService.authorStores.mockResolvedValue({ content: [] });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { unmount } = render(<QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[`/profile/${publicId}?tab=comments`]}>
            <Routes><Route path="/profile/:publicId" element={<PublicProfile />} /></Routes>
        </MemoryRouter>
    </QueryClientProvider>);

    try {
        expect(await screen.findByText('회원에게만 표시되는 예시 댓글')).toBeInTheDocument();
        expect(screen.getByRole('link', { name: '댓글 보기' })).toHaveAttribute('href', `/feed/posts/${publicId}#comment-${publicId}`);
        const comment = screen.getByRole('article', { name: '예시 프로필의 댓글' });
        expect(comment.querySelector('a.reserve-feed-post-body-link')).toHaveAttribute('href', `/feed/posts/${publicId}#comment-${publicId}`);
        act(() => useAuthStore.setState({ isLoggedIn: false, user: null, sessionRevision: 2 }));
        expect(screen.queryByText('회원에게만 표시되는 예시 댓글')).toBeNull();
        expect(await screen.findByText('공개한 가게가 없어요.')).toBeInTheDocument();
        expect(screen.queryByRole('tab', { name: '댓글' })).toBeNull();
        await waitFor(() => expect(feedService.authorComments).toHaveBeenCalledTimes(1));
    } finally {
        unmount();
        client.clear();
    }
});

it('redirects old author links while preserving the selected activity, anchor and return state', async () => {
    const id = '00000000-0000-4000-8000-000000000007';
    function Destination() {
        const { pathname, search, hash, state } = useLocation();
        return <output>{[pathname, search, hash, state.from].join(' ')}</output>;
    }
    render(<MemoryRouter initialEntries={[{ pathname: '/feed/u/' + id, search: '?tab=reviews&page=2', hash: '#review', state: { from: 'store' } }]}>
        <Routes><Route path="/feed/u/:publicId" element={<PublicProfile legacy />} />
            <Route path="/profile/:publicId" element={<Destination />} /></Routes>
    </MemoryRouter>);
    expect(await screen.findByText('/profile/' + id + ' ?tab=reviews&page=2 #review store')).toBeInTheDocument();
});

it('uses the normal store card and row and filters by a selected store public ID', async () => {
    const owner = '00000000-0000-4000-8000-000000000001';
    const first = { publicId: '00000000-0000-4000-8000-000000000002', id: 2, name: '첫 가게', rating: 4, reviewCount: 2 };
    const second = { publicId: '00000000-0000-4000-8000-000000000003', id: 3, name: '두 번째 가게', rating: 5, reviewCount: 4 };
    feedService.config.mockResolvedValue({ enabled: true });
    feedService.author.mockResolvedValue({ nickname: '예시 계정', mine: false, activityAccess: { stores: true } });
    let finishSelection;
    feedService.authorStores.mockImplementation(async (_, { store }) => store
        ? new Promise(resolve => { finishSelection = resolve; }) : { content: [first, second], totalElements: 2 });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { unmount } = render(<QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[`/profile/${owner}?tab=stores`]}>
            <Routes><Route path="/profile/:publicId" element={<PublicProfile />} /></Routes>
        </MemoryRouter>
    </QueryClientProvider>);
    try {
        expect(screen.getByLabelText('프로필을 불러오는 중')).toHaveStyle({ maxWidth: '640px' });
        const firstCard = await screen.findByRole('link', { name: '첫 가게 상세 보기' });
        expect(firstCard.closest('.reserve-store-card-shell')).toBeTruthy();
        expect(firstCard.closest('.reserve-page-container')).toHaveStyle({ maxWidth: '640px' });
        fireEvent.click(screen.getByRole('button', { name: '목록형 보기로 전환' }));
        await waitFor(() => expect(screen.getByRole('link', { name: '첫 가게 상세 보기' })).toHaveClass('reserve-store-list-row-link'));
        expect(screen.getByRole('link', { name: '첫 가게 상세 보기' }).closest('.reserve-page-container')).toHaveStyle({ maxWidth: '640px' });
        const filter = screen.getByRole('button', { name: '프로필 가게 필터' });
        filter.focus();
        fireEvent.click(filter);
        fireEvent.click(await screen.findByRole('radio', { name: '두 번째 가게' }));
        const dialog = screen.getByRole('dialog', { name: '필터' });
        fireEvent.click(screen.getByRole('button', { name: '적용' }));
        await finishModalClose(dialog);
        await waitFor(() => expect(filter).toHaveFocus());
        expect(screen.queryByRole('link', { name: '첫 가게 상세 보기' })).toBeNull();
        await act(async () => finishSelection({ content: [second], totalElements: 1 }));
        await screen.findByRole('link', { name: '두 번째 가게 상세 보기' });
        expect(screen.queryByRole('link', { name: '첫 가게 상세 보기' })).toBeNull();
        expect(feedService.authorStores).toHaveBeenCalledWith(owner, { store: second.publicId, size: 12, page: 0 }, expect.any(AbortSignal));
    } finally {
        unmount();
        client.clear();
    }
});

it('가게를 더 불러오는 동안 선택은 남아 있고 적용 전에는 목록을 바꾸지 않아요', async () => {
    const owner = '00000000-0000-4000-8000-000000000001';
    const first = { publicId: '00000000-0000-4000-8000-000000000002', id: 2, name: '첫 가게' };
    const second = { publicId: '00000000-0000-4000-8000-000000000003', id: 3, name: '둘째 가게' };
    const last = { publicId: '00000000-0000-4000-8000-000000000004', id: 4, name: '마지막 가게' };
    feedService.config.mockResolvedValue({ enabled: true });
    feedService.author.mockResolvedValue({ nickname: '예시 계정', mine: false, activityAccess: { stores: true } });
    feedService.authorStores.mockReset().mockImplementation(async (_, { page, size }) => ({
        content: size === 100 && page === 1 ? [last] : [first, second], totalElements: 101,
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { unmount } = render(<QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[`/profile/${owner}?tab=stores`]}>
            <Routes><Route path="/profile/:publicId" element={<PublicProfile />} /></Routes>
        </MemoryRouter>
    </QueryClientProvider>);
    try {
        fireEvent.click(await screen.findByRole('button', { name: '프로필 가게 필터' }));
        const more = await screen.findByRole('button', { name: '가게 더 보기' });
        fireEvent.click(screen.getByRole('radio', { name: '둘째 가게' }));
        fireEvent.click(more);
        expect(await screen.findByRole('radio', { name: '마지막 가게' })).toBeEnabled();
        expect(screen.getByRole('radio', { name: '둘째 가게', checked: true })).toBeEnabled();
        expect(screen.queryByRole('button', { name: '가게 더 보기' })).toBeNull();
        expect(feedService.authorStores).toHaveBeenCalledWith(owner, { size: 100, page: 1 }, expect.any(AbortSignal));
        expect(feedService.authorStores.mock.calls.filter(([, params]) => params.size === 12)).toHaveLength(1);
    } finally {
        unmount();
        client.clear();
    }
});

it('가게 필터 조회 권한이 사라지면 이전 가게와 필터를 함께 숨기고 실패한 조회만 재시도해요', async () => {
    const owner = '00000000-0000-4000-8000-000000000001';
    const store = { publicId: '00000000-0000-4000-8000-000000000002', id: 2, name: '예시 가게' };
    const page = { content: [store], totalElements: 1 };
    feedService.config.mockResolvedValue({ enabled: true });
    feedService.author.mockResolvedValue({ nickname: '예시 계정', mine: false, activityAccess: { stores: true } });
    feedService.authorStores.mockReset().mockResolvedValueOnce(page)
        .mockRejectedValueOnce(Object.assign(new Error('forbidden'), { status: 403 })).mockResolvedValue(page);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { unmount } = render(<QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[`/profile/${owner}?tab=stores&store=${store.publicId}`]}>
            <Routes><Route path="/profile/:publicId" element={<PublicProfile />} /></Routes>
        </MemoryRouter>
    </QueryClientProvider>);
    try {
        const placeholder = screen.getByLabelText('프로필을 불러오는 중');
        expect(placeholder.querySelectorAll('.reserve-favorites-toolbar .reserve-icon-tool--skeleton')).toHaveLength(2);
        const retry = await screen.findByRole('button', { name: '다시 불러오기' });
        expect(screen.queryByRole('link', { name: '예시 가게 상세 보기' })).toBeNull();
        expect(screen.queryByRole('button', { name: '프로필 가게 필터' })).toBeNull();
        fireEvent.click(retry);
        expect(await screen.findByRole('link', { name: '예시 가게 상세 보기' })).toBeVisible();
        expect(feedService.authorStores.mock.calls.map(([, params]) => params.size)).toEqual([12, 100, 100]);
    } finally { unmount(); client.clear(); }
});

it.each([
    ['comments', 'authorComments', '.reserve-feed-comment-block', '공개한 댓글이 없어요.'],
    ['reviews', 'authorReviews', '.reserve-review-list-row', '공개한 리뷰가 없어요.'],
])('프로필과 %s 목록이 차례로 도착해도 같은 골격을 유지하고 응답 후 해제해요', async (tab, read, row, empty) => {
    const owner = '00000000-0000-4000-8000-000000000001';
    let finish;
    const pending = new Promise(resolve => { finish = resolve; });
    feedService.config.mockResolvedValue({ enabled: true });
    feedService.author.mockResolvedValue({ nickname: '예시 계정', mine: false, activityAccess: { [tab]: true } });
    feedService[read].mockReturnValueOnce(pending);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { container, unmount } = render(<QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[`/profile/${owner}?tab=${tab}`]}>
            <Routes><Route path="/profile/:publicId" element={<PublicProfile />} /></Routes>
        </MemoryRouter>
    </QueryClientProvider>);
    try {
        expect(screen.getByLabelText('프로필을 불러오는 중').querySelectorAll(row)).toHaveLength(3);
        await screen.findByRole('heading', { name: '예시 계정' });
        await waitFor(() => expect(container.querySelectorAll(`[data-feed-loading] ${row}`)).toHaveLength(3));
        expect(container.querySelector('.reserve-feed-gallery')).toBeNull();
        await act(async () => finish({ content: [], totalElements: 0 }));
        expect(await screen.findByText(empty)).toBeVisible();
        expect(container.querySelector('[data-feed-loading]')).toBeNull();
    } finally { unmount(); client.clear(); }
});

it('renders profile reviews with the original review controls and exact store review link', async () => {
    const owner = '00000000-0000-4000-8000-000000000001';
    const storePublicId = '00000000-0000-4000-8000-000000000002';
    feedService.config.mockResolvedValue({ enabled: true });
    feedService.author.mockResolvedValue({ nickname: '예시 계정', mine: false, activityAccess: { reviews: true } });
    feedService.authorReviews.mockResolvedValue({ content: [{ id: 43, storeName: '공개 가게', storePublicId, review: { id: 43, storeId: 2, storePublicId,
        storeName: '별도 가게 라벨', title: '원본 리뷰', content: '합성 리뷰 본문', rating: 5, memberName: '예시 계정',
        interactions: { liked: true, likeCount: 1, commentCount: 2 } } }], totalElements: 1 });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { unmount } = render(<QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[`/profile/${owner}?tab=reviews`]}>
            <Routes><Route path="/profile/:publicId" element={<PublicProfile />} /></Routes>
        </MemoryRouter>
    </QueryClientProvider>);
    try {
        expect(await screen.findByRole('link', { name: '가게에서 이 리뷰 보기 · 원본 리뷰' }))
            .toHaveAttribute('href', `/store/${storePublicId}?reviewId=43`);
        expect(screen.getByRole('link', { name: '공개 가게' })).toHaveAttribute('href', `/store/${storePublicId}?reviewId=43`);
        expect(screen.getByRole('button', { name: '좋아요 취소' })).toHaveAttribute('aria-pressed', 'true');
        expect(screen.getByRole('button', { name: '댓글 보기' })).toHaveTextContent('2');
        expect(screen.queryByText('별도 가게 라벨')).toBeNull();
    } finally {
        unmount();
        client.clear();
    }
});

it('opens a permitted conversation once and drops its response after a session change', async () => {
    const id = '00000000-0000-4000-8000-000000000009';
    useAuthStore.setState({ isLoggedIn: true, user: { id: 11 }, sessionRevision: 9 });
    useMessengerStore.setState({ open: false });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(interactionKeys.config(), { enabled: false });
    feedService.config.mockResolvedValue({ enabled: false });
    feedService.author.mockResolvedValue({ nickname: '예시 프로필', mine: false, activityAccess: {}, canMessage: null });
    let finish;
    chatService.openDirectProfile.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const { unmount } = render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/profile/' + id]}>
        <Routes><Route path="/profile/:publicId" element={<PublicProfile />} /></Routes>
    </MemoryRouter></QueryClientProvider>);
    try {
        expect(await screen.findByRole('heading', { name: '예시 프로필' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: '메시지 보내기' })).toBeNull();
        feedService.author.mockResolvedValue({ nickname: '예시 프로필', mine: false, activityAccess: {}, canMessage: true });
        await act(() => client.invalidateQueries({ queryKey: ['feed', 'author', id] }));
        const open = await screen.findByRole('button', { name: '메시지 보내기' });
        fireEvent.click(open);
        fireEvent.click(open);
        await waitFor(() => expect(chatService.openDirectProfile).toHaveBeenCalledTimes(1));
        expect(chatService.openDirectProfile).toHaveBeenCalledWith(id, expect.any(AbortSignal));
        await act(async () => {
            advanceSession();
            useAuthStore.setState({ isLoggedIn: false, user: null, sessionRevision: 10 });
            finish({ type: 'DIRECT', roomId: 55 });
        });
        expect(useMessengerStore.getState().open).toBe(false);
        expect(screen.queryByRole('button', { name: '메시지 보내기' })).toBeNull();
    } finally { unmount(); client.clear(); }
});

it('reads a favorites page once and uses its confirmed status for each row', async () => {
    const ids = [7, 8].map(n => '00000000-0000-4000-8000-00000000000' + n);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(interactionKeys.config(), { enabled: true });
    feedService.profileFavorite.mockClear();
    feedService.favoriteProfiles.mockResolvedValue({ content: ids.map((publicId, i) => ({ publicId, nickname: '예시 ' + i })), totalElements: 2 });
    const { unmount } = render(<QueryClientProvider client={client}><MemoryRouter>
        <FavoriteProfiles view="list" showEmpty />
    </MemoryRouter></QueryClientProvider>);
    try {
        expect(await screen.findByRole('link', { name: '예시 1의 프로필' })).toHaveAttribute('href', '/profile/' + ids[1]);
        expect(screen.getAllByRole('button', { name: '프로필 좋아요 취소' })).toHaveLength(2);
        expect(feedService.favoriteProfiles).toHaveBeenCalledTimes(1);
        expect(feedService.profileFavorite).not.toHaveBeenCalled();
    } finally { unmount(); client.clear(); }
});

it.each(['cards', 'list'])('좋아요한 사람을 불러올 때 %s 보기의 프로필과 하트 자리를 유지해요', view => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    feedService.favoriteProfiles.mockReturnValueOnce(new Promise(() => {}));
    const { unmount, container } = render(<QueryClientProvider client={client}><MemoryRouter>
        <FavoriteProfiles view={view} showEmpty />
    </MemoryRouter></QueryClientProvider>);
    try {
        expect(screen.getByRole('status', { name: '좋아요한 사람을 불러오는 중' })).toHaveAttribute('aria-busy', 'true');
        expect(container.querySelectorAll('.reserve-liked-profile')).toHaveLength(4);
        expect(container.querySelector('.reserve-liked-profile').classList.contains('is-card')).toBe(view === 'cards');
        expect(container.querySelector('.reserve-identity-link .reserve-skeleton-block')).toHaveStyle({ width: '40px', height: '40px' });
        expect(container.querySelector('button,a')).toBeNull();
    } finally {
        unmount();
        client.clear();
    }
});
