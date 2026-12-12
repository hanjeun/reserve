import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import PublicProfile from './PublicProfile';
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
    author: vi.fn(), authorComments: vi.fn(), authorStores: vi.fn(), config: vi.fn(),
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
