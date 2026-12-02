import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { interactionKeys } from '../../hooks/feedInteractionQueries';
import service from '../../services/feedInteractionService';
import useAuthStore from '../../store/useAuthStore';
import FeedPostCard from './FeedPostCard';

vi.mock('../../services/feedInteractionService', () => ({ default: { config: vi.fn(), status: vi.fn(), setLike: vi.fn() } }));
vi.mock('../../hooks/useMessage', () => ({ default: () => ({ message: { success: vi.fn(), error: vi.fn() } }) }));

const post = { id: 7, publicId: '00000000-0000-4000-8000-000000000007', state: 'PUBLISHED', mine: true, author: { nickname: '작성자' } };
const status = { type: 'POST', targetId: 7, liked: false, likeCount: 2, commentCount: 3 };
let client;
beforeEach(() => {
    vi.resetAllMocks();
    service.config.mockResolvedValue({ enabled: true });
    useAuthStore.setState({ user: { id: 12 }, isLoggedIn: true });
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(interactionKeys.config(), { enabled: true });
});
afterEach(() => { client.clear(); useAuthStore.setState({ user: null, isLoggedIn: false }); });

function cards(content) {
    return <QueryClientProvider client={client}><MemoryRouter>{content}</MemoryRouter></QueryClientProvider>;
}

it('uses the list counts, a newer like response and a refreshed page without an individual GET', async () => {
    const page = updatedAt => cards(<FeedPostCard post={{ ...post, interactionStatus: status }} pageUpdatedAt={updatedAt} />);
    const { rerender } = render(page(Date.now() - 5000));
    expect(screen.getByRole('button', { name: '좋아요' })).toHaveTextContent('2');
    expect(screen.getByRole('link', { name: '댓글 보기' })).toHaveTextContent('3');
    service.setLike.mockResolvedValue({ ...status, liked: true, likeCount: 3, commentCount: 4 });
    fireEvent.click(screen.getByRole('button', { name: '좋아요' }));
    await waitFor(() => expect(screen.getByRole('link', { name: '댓글 보기' })).toHaveTextContent('4'));
    expect(service.setLike).toHaveBeenCalledWith('POST', 7, true);
    expect(screen.getByRole('button', { name: '좋아요 취소' })).toHaveTextContent('3');
    rerender(page(Date.now() + 1000));
    expect(screen.getByRole('button', { name: '좋아요' })).toHaveTextContent('2');
    expect(screen.getByRole('link', { name: '댓글 보기' })).toHaveTextContent('3');
    expect(service.status).not.toHaveBeenCalled();
});

it('keeps unverified own rows passive and preserves the public feed status lookup', async () => {
    const stamped = Date.now();
    const { rerender } = render(cards(<>
        <FeedPostCard post={post} pageUpdatedAt={stamped} />
        <FeedPostCard post={{ ...post, state: 'HIDDEN', interactionStatus: status }} pageUpdatedAt={stamped} />
        <FeedPostCard post={{ ...post, id: 8, interactionStatus: status }} pageUpdatedAt={stamped} />
    </>));
    expect(screen.queryByRole('link', { name: '댓글 보기' })).not.toBeInTheDocument();
    expect(service.status).not.toHaveBeenCalled();
    service.status.mockResolvedValue(status);
    rerender(cards(<FeedPostCard post={post} />));
    expect(await screen.findByRole('button', { name: '좋아요' })).toHaveTextContent('2');
    expect(service.status).toHaveBeenCalledTimes(1);
});
