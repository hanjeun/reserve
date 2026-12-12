import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Link, MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import FeedComments from './FeedComments';
import PostInteractionBar from './PostInteractionBar';
import { interactionKeys } from '../../hooks/feedInteractionQueries';
import useAuthStore from '../../store/useAuthStore';

const fixture = vi.hoisted(() => ({ config: vi.fn(), comments: vi.fn(), comment: vi.fn(), replies: vi.fn(), create: vi.fn(), reduced: false, profile: null,
    message: { error: vi.fn(), warning: vi.fn(), success: vi.fn() } }));
vi.mock('../../services/feedInteractionService', () => ({ default: {
    config: (...args) => fixture.config(...args), status: async () => ({ commentCount: 1 }),
    comments: (...args) => fixture.comments(...args),
    comment: (...args) => fixture.comment(...args),
    replies: (...args) => fixture.replies(...args),
    createComment: (...args) => fixture.create(...args),
} }));
vi.mock('../../hooks/feedQueries', () => ({ useFeedProfile: () => ({ data: fixture.profile, isSuccess: true }) }));
vi.mock('../../hooks/useMessage', () => ({ default: () => ({ message: fixture.message, confirm: vi.fn() }) }));
vi.mock('../../hooks/useReducedMotion', () => ({ default: () => fixture.reduced }));
vi.mock('../chat/ChatComposer', () => ({ default: ({ value, onChange, onSend, inputLabel, sendText, disabled, sending }) => <>
    <textarea aria-label={inputLabel} value={value} onChange={event => onChange(event.target.value)} />
    <button type="button" onClick={onSend} disabled={disabled || sending}>{sendText}</button></> }));
vi.mock('./ContentLikeButton', () => ({ default: () => null }));

const empty = { content: [], page: { totalElements: 0 } };
const clients = [];
let scroll;
beforeEach(() => {
    fixture.reduced = false;
    fixture.profile = null; fixture.create.mockReset(); Object.values(fixture.message).forEach(mock => mock.mockClear());
    fixture.comments.mockReset().mockResolvedValue(empty);
    fixture.comment.mockReset();
    fixture.replies.mockReset().mockResolvedValue(empty);
    fixture.config.mockReset().mockResolvedValue({ enabled: true });
    useAuthStore.setState({ user: null, isLoggedIn: false, sessionRevision: 0 });
    scroll = vi.fn();
    vi.stubGlobal('requestAnimationFrame', callback => setTimeout(callback, 0));
    vi.stubGlobal('cancelAnimationFrame', clearTimeout);
    Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: scroll });
});
afterEach(() => { clients.splice(0).forEach(client => client.clear()); vi.unstubAllGlobals(); });

function Harness() {
    const location = useLocation();
    return <><Link to="/feed/posts/00000000-0000-4000-8000-000000000023">게시물 열기</Link>
        <PostInteractionBar targetId={23} postPublicId="00000000-0000-4000-8000-000000000023" />
        {location.pathname === '/feed/posts/00000000-0000-4000-8000-000000000023' && <FeedComments postId={23} postPublicId="00000000-0000-4000-8000-000000000023" />}</>;
}
function view(path = '/feed', cached = false, configCached = false) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: 0 } } });
    clients.push(client);
    if (cached) client.setQueryData(interactionKeys.comments(23), { pages: [empty], pageParams: [0] });
    if (configCached) client.setQueryData(interactionKeys.config(), { enabled: true });
    render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[path]}><Harness /></MemoryRouter></QueryClientProvider>);
    return client;
}

it('does not hide a failed initial comment policy as a disabled feature', async () => {
    fixture.config.mockRejectedValueOnce({ code: 'ERR_NETWORK' });
    view('/feed/posts/00000000-0000-4000-8000-000000000023');
    expect(await screen.findByRole('alert')).toHaveTextContent('댓글 상태를 불러오지 못했어요.');
    expect(screen.getByRole('alert')).toHaveTextContent('서버에 연결할 수 없어요.');
    expect(fixture.comments).not.toHaveBeenCalled();
});

it('collapses failed comment and cached policy reads and recovers both through one retry', async () => {
    fixture.comments.mockRejectedValueOnce({ status: 503 });
    let failPolicy;
    fixture.config.mockImplementationOnce(() => new Promise((_, reject) => { failPolicy = reject; }));
    const client = view('/feed/posts/00000000-0000-4000-8000-000000000023', false, true);
    await screen.findByRole('alert');
    let refresh;
    act(() => { refresh = client.invalidateQueries({ queryKey: interactionKeys.config() }); });
    await waitFor(() => expect(screen.getByRole('button', { name: '다시 불러오기' })).toBeDisabled());
    await act(async () => { failPolicy({ status: 503 }); await refresh; });
    await waitFor(() => expect(screen.getByRole('button', { name: '다시 불러오기' })).toBeEnabled());
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: '다시 불러오기' }));
    await screen.findByText('아직 댓글이 없어요.');
    expect(fixture.config).toHaveBeenCalledTimes(2);
    expect(fixture.comments).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
});

it('reports a failed save as a message while retaining the comment draft', async () => {
    useAuthStore.setState({ user: { id: 7 }, isLoggedIn: true });
    fixture.profile = { publicId: 'fixture-profile', nickname: '합성 작성자' };
    fixture.create.mockRejectedValue(new Error('댓글을 저장하지 못했어요.'));
    view('/feed/posts/00000000-0000-4000-8000-000000000023'); await screen.findByText('아직 댓글이 없어요.');
    fireEvent.change(screen.getByLabelText('댓글 내용'), { target: { value: '작성 중인 합성 댓글' } });
    fireEvent.click(screen.getByRole('button', { name: '댓글 남기기' }));
    await waitFor(() => expect(fixture.message.error).toHaveBeenCalledExactlyOnceWith('댓글을 저장하지 못했어요.'));
    expect(screen.getByLabelText('댓글 내용')).toHaveValue('작성 중인 합성 댓글');
    expect(screen.queryByRole('alert')).toBeNull();
});

it('opens the comments link and waits for the first read before scrolling to the comments heading', async () => {
    let finish;
    fixture.comments.mockReturnValue(new Promise(resolve => { finish = resolve; }));
    view();
    fireEvent.click(await screen.findByRole('link', { name: '댓글 보기' }));
    await waitFor(() => expect(fixture.comments).toHaveBeenCalledTimes(1));
    expect(scroll).not.toHaveBeenCalled();
    await act(async () => finish(empty));
    await waitFor(() => expect(scroll).toHaveBeenCalledTimes(1));
    expect(scroll.mock.contexts[0]).toBe(screen.getByRole('region', { name: '댓글' }));
    expect(scroll).toHaveBeenCalledWith({ block: 'start', behavior: 'smooth' });
});

it('scrolls cached comments once, ignores background reads, and responds to another explicit comment click', async () => {
    const client = view('/feed/posts/00000000-0000-4000-8000-000000000023#comments', true);
    await waitFor(() => expect(scroll).toHaveBeenCalledTimes(1));
    await act(async () => client.setQueryData(interactionKeys.comments(23), { pages: [{ ...empty }], pageParams: [0] }));
    expect(scroll).toHaveBeenCalledTimes(1);
    fireEvent.click(await screen.findByRole('link', { name: '댓글 보기' }));
    await waitFor(() => expect(scroll).toHaveBeenCalledTimes(2));
});

it.each([23, 99])('opens a UUID comment only within its own post (%s)', async postId => {
    const publicId = '00000000-0000-4000-8000-000000000024';
    fixture.comment.mockResolvedValue({ id: 24, publicId, postId, state: 'PUBLISHED', content: '바로가기 댓글',
        author: { publicId: '00000000-0000-4000-8000-000000000007', nickname: '점검 작성자' }, images: [] });
    const client = view('/feed/posts/00000000-0000-4000-8000-000000000023#comment-' + publicId);
    await waitFor(() => expect(client.getQueryData(interactionKeys.comment(publicId))).toBeDefined());
    expect(fixture.comment).toHaveBeenCalledWith(publicId, expect.any(AbortSignal));
    if (postId === 23) {
        await screen.findByText('바로가기 댓글');
        await waitFor(() => expect(scroll).toHaveBeenCalledWith({ block: 'center', behavior: 'smooth' }));
    } else {
        expect(screen.queryByText('바로가기 댓글')).not.toBeInTheDocument();
        expect(scroll).not.toHaveBeenCalled();
    }
});

it('opens a linked reply in comment order and sends its target without making a deeper branch', async () => {
    const publicId = '00000000-0000-4000-8000-000000000024';
    const author = { publicId: '00000000-0000-4000-8000-000000000007', nickname: '답글 작성자' };
    const root = { id: 10, postId: 23, state: 'PUBLISHED', content: '상위 댓글', replyCount: 1, author, images: [] };
    const reply = { id: 24, publicId, parentId: root.id, postId: 23, state: 'PUBLISHED', content: '바로가기 답글', author, images: [] };
    useAuthStore.setState({ user: { id: 8 }, isLoggedIn: true });
    fixture.profile = { publicId: 'fixture-profile', nickname: '내 프로필' };
    fixture.comments.mockResolvedValue({ content: [{ ...root, id: 9, content: '먼저 작성된 댓글' }, root] });
    fixture.comment.mockImplementation(async id => id === publicId ? reply : root);
    fixture.replies.mockResolvedValue({ content: [reply] });
    fixture.create.mockResolvedValue({ ...reply, id: 25, content: '새 답글' });
    view('/feed/posts/00000000-0000-4000-8000-000000000023#comment-' + publicId);

    const row = (await screen.findByText(reply.content)).closest('article');
    await waitFor(() => expect(scroll.mock.contexts[0]).toBe(row.parentElement));
    expect(screen.getByText('먼저 작성된 댓글').closest('article').compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(row.querySelector('button[aria-label="답글"]'));
    const mention = screen.getByText('@답글 작성자');
    expect(mention).toHaveClass('reserve-feed-reply-mention');
    expect(mention.parentElement).toHaveTextContent('@답글 작성자님에게 답글');
    fireEvent.change(screen.getByLabelText('답글 내용'), { target: { value: '새 답글' } });
    fireEvent.click(screen.getByRole('button', { name: '답글 남기기' }));
    await waitFor(() => expect(fixture.create).toHaveBeenCalledWith(23, expect.objectContaining({ parentId: root.id, replyToId: reply.id, content: '새 답글' })));
});

it('addresses a first reply to the author of its root comment', async () => {
    const root = { id: 10, postId: 23, state: 'PUBLISHED', content: '원댓글', author: { nickname: '노아' }, images: [] };
    useAuthStore.setState({ user: { id: 8 }, isLoggedIn: true });
    fixture.profile = { publicId: 'fixture-profile', nickname: '내 프로필' };
    fixture.comments.mockResolvedValue({ content: [root] });
    fixture.create.mockResolvedValue({ ...root, id: 25, parentId: root.id, content: '노아님 안녕하세요?' });
    view('/feed/posts/00000000-0000-4000-8000-000000000023#comments');

    const row = (await screen.findByText(root.content)).closest('article');
    fireEvent.click(row.querySelector('button[aria-label="답글"]'));
    expect(screen.getByText('@노아')).toHaveClass('reserve-feed-reply-mention');
    fireEvent.change(screen.getByLabelText('답글 내용'), { target: { value: '노아님 안녕하세요?' } });
    fireEvent.click(screen.getByRole('button', { name: '답글 남기기' }));
    await waitFor(() => expect(fixture.create).toHaveBeenCalledWith(23, expect.objectContaining({
        parentId: root.id, replyToId: root.id, content: '노아님 안녕하세요?',
    })));
});

it('leaves a normal post visit at the post instead of jumping to its comments', async () => {
    view();
    fireEvent.click(screen.getByRole('link', { name: '게시물 열기' }));
    await screen.findByText('아직 댓글이 없어요.');
    expect(scroll).not.toHaveBeenCalled();
});

it('respects reduced motion and also reaches a comment read error without waiting forever', async () => {
    fixture.reduced = true;
    fixture.comments.mockRejectedValue(Object.assign(new Error('offline'), { status: 503 }));
    view('/feed/posts/00000000-0000-4000-8000-000000000023#comments');
    await screen.findByText('댓글을 불러오지 못했어요.');
    await waitFor(() => expect(scroll).toHaveBeenCalledWith({ block: 'start', behavior: 'auto' }));
});
