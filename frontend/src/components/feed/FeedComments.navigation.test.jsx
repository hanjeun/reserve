import { StrictMode, Suspense } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Link, MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import FeedComments from './FeedComments';
import PostInteractionBar from './PostInteractionBar';
import { interactionKeys } from '../../hooks/feedInteractionQueries';
import useAuthStore from '../../store/useAuthStore';

const fixture = vi.hoisted(() => ({ config: vi.fn(), comments: vi.fn(), comment: vi.fn(), replies: vi.fn(), create: vi.fn(), reduced: false, profile: null,
    confirm: vi.fn(), message: { error: vi.fn(), warning: vi.fn(), success: vi.fn() } }));
vi.mock('../../services/feedInteractionService', () => ({ default: {
    config: (...args) => fixture.config(...args), status: async () => ({ commentCount: 1 }),
    comments: (...args) => fixture.comments(...args),
    comment: (...args) => fixture.comment(...args),
    replies: (...args) => fixture.replies(...args),
    createComment: (...args) => fixture.create(...args),
} }));
vi.mock('../../hooks/feedQueries', () => ({ useFeedProfile: () => ({ data: fixture.profile, isSuccess: true }) }));
vi.mock('../../hooks/useMessage', () => ({ default: () => ({ message: fixture.message, confirm: fixture.confirm }) }));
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
    fixture.confirm.mockClear();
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
    const navigate = useNavigate();
    return <><Link to="/feed/posts/00000000-0000-4000-8000-000000000023">게시물 열기</Link>
        <button type="button" onClick={() => navigate(-1)}>뒤로</button>
        {location.pathname.startsWith('/profile/') && <h1>공개 프로필</h1>}
        <PostInteractionBar targetId={23} postPublicId="00000000-0000-4000-8000-000000000023" />
        {location.pathname === '/feed/posts/00000000-0000-4000-8000-000000000023' && <FeedComments postId={23} postPublicId="00000000-0000-4000-8000-000000000023" />}</>;
}
function view(path = '/feed', cached = false, configCached = false, gcTime = 0) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime } } });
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

const postRoute = '/feed/posts/00000000-0000-4000-8000-000000000023';
const author = { publicId: '00000000-0000-4000-8000-000000000007', nickname: '합성 작성자' };
const thread = { id: 10, postId: 23, state: 'PUBLISHED', content: '원 댓글', replyCount: 1, author, images: [] };
const mention = { ...thread, id: 11, parentId: 10, content: '프로필 연결 답글', replyCount: 0,
    replyMention: { nickname: '대상', profilePublicId: author.publicId } };
const pageOf = (row, totalElements = 1) => ({ content: [row], page: { totalElements } });
const back = () => fireEvent.click(screen.getByRole('button', { name: '뒤로' }));

it('댓글을 지우면 취소를 확인하고 원문으로 되돌리면 바로 닫아요', async () => {
    useAuthStore.setState({ user: { id: 8 }, isLoggedIn: true });
    fixture.profile = author;
    fixture.comments.mockResolvedValue(pageOf({ ...thread, mine: true, replyCount: 0 }));
    view(postRoute);
    fireEvent.click(await screen.findByRole('button', { name: '댓글 메뉴' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: '댓글 수정' }));
    const input = await screen.findByLabelText('댓글 수정 내용');
    const cancel = screen.getByRole('button', { name: '댓글 수정 취소' });
    fireEvent.change(input, { target: { value: '' } });
    fireEvent.click(cancel);
    expect(fixture.confirm).toHaveBeenCalledTimes(1);
    act(() => fixture.confirm.mock.lastCall[0].onCancel());
    fireEvent.change(input, { target: { value: thread.content } });
    fireEvent.click(cancel);
    expect(fixture.confirm).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText('댓글 내용')).toHaveValue('');
});

async function openMention() {
    fireEvent.click(await screen.findByRole('link', { name: '@대상' }));
    await screen.findByRole('heading', { name: '공개 프로필' });
}

it('restores the same reply when backing out of a still loading profile in StrictMode', async () => {
    fixture.comments.mockResolvedValue(pageOf(thread));
    fixture.replies.mockResolvedValue(pageOf(mention));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
    clients.push(client);
    const loading = new Promise(() => {});
    function Detail() {
        if (useLocation().pathname.startsWith('/profile/')) throw loading;
        return <FeedComments postId={23} postPublicId="00000000-0000-4000-8000-000000000023" />;
    }
    function Loading() {
        const navigate = useNavigate();
        return <button type="button" onClick={() => navigate(-1)}>뒤로</button>;
    }
    render(<StrictMode><QueryClientProvider client={client}><MemoryRouter initialEntries={[postRoute]} useTransitions={false}>
        <Suspense fallback={<Loading />}><Detail /></Suspense>
    </MemoryRouter></QueryClientProvider></StrictMode>);
    fireEvent.click(await screen.findByRole('button', { name: '답글 1개 보기' }));
    const link = await screen.findByRole('link', { name: '@대상' });
    const shift = vi.fn();
    vi.stubGlobal('scrollBy', shift);
    link.getBoundingClientRect = () => ({ top: 250 });
    fireEvent.click(link);
    await screen.findByRole('button', { name: '뒤로' });
    link.getBoundingClientRect = () => ({ top: 600 });
    back();
    await waitFor(() => expect(link).toHaveFocus());
    expect(shift).toHaveBeenCalledExactlyOnceWith({ top: 350, behavior: 'instant' });
    expect(screen.getByRole('button', { name: '답글 접기' })).toBeVisible();
});

it('restores open replies and both page depths after a mention even when the query cache expired', async () => {
    const first = { ...thread, id: 8, content: '첫 번째 원 댓글' };
    const other = { ...first, id: 9, parentId: 8, content: '다른 답글' };
    const pages = [{ ...other, id: 12, parentId: 10, content: '먼저 읽은 답글' }, mention,
        { ...other, id: 13, parentId: 10, content: '아직 안 읽은 답글' }];
    fixture.comments.mockImplementation(async (_, { page }) => pageOf(page ? { ...thread, replyCount: 3 } : first, 2));
    fixture.replies.mockImplementation(async (id, { page }) => id === 8 ? pageOf(other) : pageOf(pages[page], 3));
    const shift = vi.fn();
    vi.stubGlobal('scrollBy', shift);
    const client = view(postRoute + '#comments');
    fireEvent.click(await screen.findByRole('button', { name: '댓글 더 보기' }));
    fireEvent.click(await screen.findByRole('button', { name: '답글 1개 보기' }));
    await screen.findByText(other.content);
    fireEvent.click(await screen.findByRole('button', { name: '답글 3개 보기' }));
    fireEvent.click(await screen.findByRole('button', { name: '답글 더 보기' }));
    const link = await screen.findByRole('link', { name: '@대상' });
    link.getBoundingClientRect = () => ({ top: 120 });
    await openMention();
    scroll.mockClear();
    fixture.replies.mockClear();
    client.removeQueries({ queryKey: interactionKeys.comments(23) });
    client.removeQueries({ queryKey: interactionKeys.replies(8) });
    client.removeQueries({ queryKey: interactionKeys.replies(10) });
    back();
    await waitFor(() => expect(screen.getByRole('link', { name: '@대상' })).toHaveFocus());
    expect(screen.getAllByRole('button', { name: '답글 접기' })).toHaveLength(2);
    expect(screen.getByText(other.content)).toBeVisible();
    expect(screen.getByText(pages[0].content)).toBeVisible();
    expect(screen.queryByText(pages[2].content)).toBeNull();
    expect(fixture.replies.mock.calls.map(([id, { page }]) => [id, page])).toEqual([[8, 0], [10, 0], [10, 1]]);
    expect(scroll).not.toHaveBeenCalled();
    expect(shift).toHaveBeenCalledWith({ top: -120, behavior: 'instant' });
    fireEvent.click(screen.getByRole('button', { name: '답글 더 보기' }));
    await screen.findByText(pages[2].content);
});

it('keeps pages local to a history entry and consumes the return before an ordinary author link', async () => {
    const extra = { ...thread, id: 12, parentId: thread.id, content: '새 방문에서만 읽은 답글' };
    fixture.comments.mockResolvedValue(pageOf({ ...thread, replyCount: 2 }));
    fixture.replies.mockImplementation(async (_, { page }) => pageOf(page ? extra : mention, 2));
    view(postRoute, false, false, Infinity);
    fireEvent.click(await screen.findByRole('button', { name: '답글 2개 보기' }));
    await openMention();
    fireEvent.click(screen.getByRole('link', { name: '게시물 열기' }));
    fireEvent.click(await screen.findByRole('button', { name: '답글 2개 보기' }));
    fireEvent.click(await screen.findByRole('button', { name: '답글 더 보기' }));
    await screen.findByText(extra.content);
    back();
    await screen.findByRole('heading', { name: '공개 프로필' });
    back();
    const link = await screen.findByRole('link', { name: '@대상' });
    expect(screen.queryByText(extra.content)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '답글 더 보기' }));
    await screen.findByText(extra.content);
    expect(fixture.replies).toHaveBeenCalledTimes(2);
    fireEvent.click(link.closest('article').querySelector('a.reserve-feed-post-name'));
    await screen.findByRole('heading', { name: '공개 프로필' });
    back();
    expect(await screen.findByRole('button', { name: '답글 2개 보기' })).toHaveAttribute('aria-expanded', 'false');
});

it.each([{ user: { id: 8 } }, { sessionRevision: 1 }])('does not restore a mention after an account or session change %o', async next => {
    useAuthStore.setState({ user: { id: 7 }, isLoggedIn: true });
    fixture.comments.mockResolvedValue(pageOf(thread));
    fixture.replies.mockResolvedValue(pageOf(mention));
    view(postRoute);
    fireEvent.click(await screen.findByRole('button', { name: '답글 1개 보기' }));
    await openMention();
    act(() => useAuthStore.setState(next));
    back();
    expect(await screen.findByRole('button', { name: '답글 1개 보기' })).toHaveAttribute('aria-expanded', 'false');
    expect(fixture.replies).toHaveBeenCalledTimes(1);
});

it.each(['touchstart', 'keydown'])('does not move focus after %s while the restored replies are loading', async type => {
    fixture.comments.mockResolvedValue(pageOf(thread));
    let finish;
    fixture.replies.mockResolvedValueOnce(pageOf(mention)).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const client = view(postRoute);
    fireEvent.click(await screen.findByRole('button', { name: '답글 1개 보기' }));
    await openMention();
    client.removeQueries({ queryKey: interactionKeys.replies(thread.id) });
    back();
    await waitFor(() => expect(finish).toBeDefined());
    fireEvent(window, new Event(type));
    await act(async () => finish(pageOf(mention)));
    const link = await screen.findByRole('link', { name: '@대상' });
    await act(async () => { await new Promise(resolve => requestAnimationFrame(resolve)); });
    expect(link).not.toHaveFocus();
});

it('respects a collapsed deep link and skips a removed branch after a mention', async () => {
    const publicId = '00000000-0000-4000-8000-000000000024';
    const other = { ...thread, id: 20, content: '링크 원 댓글', replyCount: 2 };
    const linked = { ...other, id: 24, publicId, parentId: 20, content: '직접 연결한 답글' };
    fixture.comments.mockResolvedValue({ content: [other, thread] });
    fixture.comment.mockImplementation(async id => id === publicId ? linked : other);
    fixture.replies.mockImplementation(async id => pageOf(id === 20 ? linked : mention));
    const client = view(postRoute + '#comment-' + publicId);
    await screen.findByText(linked.content);
    fireEvent.click(screen.getByRole('button', { name: '답글 접기' }));
    fireEvent.click(screen.getByRole('button', { name: '답글 1개 보기' }));
    await openMention();
    fixture.comments.mockResolvedValue({ content: [other, { ...thread, replyCount: 0 }] });
    client.removeQueries({ queryKey: interactionKeys.all() });
    fixture.replies.mockClear();
    back();
    await screen.findByText(thread.content);
    await waitFor(() => expect(client.getQueryData(interactionKeys.comment(20))).toMatchObject({ id: 20 }));
    expect(screen.getByRole('button', { name: '답글 2개 보기' })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('link', { name: '@대상' })).toBeNull();
    expect(fixture.replies).not.toHaveBeenCalled();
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
