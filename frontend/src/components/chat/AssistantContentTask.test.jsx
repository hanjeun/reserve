import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import api from '../../api/axios';
import { advanceSession, currentSession } from '../../api/sessionScope';
import { planAssistantTask } from '../../utils/assistantTasks';
import AssistantContentTask from './AssistantContentTask';

const mock = vi.hoisted(() => ({ auth: {}, confirm: vi.fn(), navigate: vi.fn(),
    message: { success: vi.fn(), warning: vi.fn(), error: vi.fn() } }));
vi.mock('../../api/axios', () => ({ default: { get: vi.fn(), post: vi.fn(), delete: vi.fn() } }));
vi.mock('../../store/useAuthStore', () => ({ default: Object.assign(pick => pick(mock.auth), { getState: () => mock.auth }) }));
vi.mock('../../hooks/useMessage', () => ({ default: () => mock }));
vi.mock('../feed/FeedItemMenu', () => ({ default: ({ actions }) => actions.filter(Boolean).map(action =>
    <button key={action.key} onClick={action.onClick}>{action.label}</button>) }));
vi.mock('../feed/FeedEditor', () => ({ default: ({ open, post, onClose }) => open
    && <button onClick={onClose}>{post ? '수정 화면 ' + post.id : '작성 화면'}</button> }));
vi.mock('../store-news/StoreNewsEditor', () => ({ default: ({ open, newsId }) => open && <div>소식 편집 {newsId}</div> }));
vi.mock('../common/InquiryModal', () => ({ default: ({ open, onClose }) => open && <button onClick={onClose}>문의 작성 화면</button> }));
vi.mock('../common/FormSelect', () => ({ default: ({ id, options, value, onChange }) =>
    <select id={id} value={value ?? ''} onChange={event => onChange(Number(event.target.value))}><option value="" />
        {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select> }));
vi.mock('../common/FormModal', async original => ({
    FormField: (await original()).FormField,
    default: ({ open, children, onClose, onSubmit, submitDisabled, submitting, submitText }) => open && <div role="dialog">
        {children}<button onClick={onClose}>취소</button>
        <button disabled={submitDisabled || submitting} onClick={onSubmit}>{submitText}</button>
    </div>,
}));

const post = { id: 23, publicId: '57d9d90f-b955-427a-b718-920029fc431b', mine: true, state: 'PUBLISHED', revision: 4, content: '연습용 게시물' };
const store = { id: 8, name: '모의 공방', reservationEnabled: true };
const questions = { feed: '내 게시물 목록', promotion: '가게 홍보 문구', support: '내 문의 내역' };
let stores;
let detail;
let inquiries;

beforeEach(() => {
    vi.resetAllMocks();
    mock.auth = { isLoggedIn: true, user: { id: 15, role: 'ADMIN' }, sessionRevision: currentSession().epoch };
    mock.confirm.mockReturnValue({});
    detail = post;
    stores = [store, { id: 11, name: '모의 식당', waitingEnabled: true }];
    inquiries = { content: [
        { id: 1, memberId: 15, title: '일정 문의', statusDisplayName: '답변 완료', content: '전달하지 않을 상세 내용',
            memberEmail: 'private@example.invalid', answer: '가게 페이지에서 확인해주세요.' },
        { id: 2, memberId: 8, title: '다른 계정 문의', answer: '다른 계정 답변' },
    ], page: { totalElements: 2 } };
    api.get.mockImplementation(async path => {
        if (path === '/api/feed/config' || path === '/api/store-news/config') return { enabled: true };
        if (path === '/api/feed/me/posts') return { content: [post, { ...post, id: 24, mine: false, content: '다른 글' },
            { ...post, id: 25, state: 'DELETED', content: '삭제 글' }, { ...post, id: 26, state: 'DRAFT', content: '초안 글' }] };
        if (path === '/api/feed/posts/23') return detail;
        if (path === '/api/inquiries/my') return inquiries;
        if (path === '/api/store-news/stores') return stores;
        throw new Error('Unexpected read ' + path);
    });
    api.post.mockImplementation(async (path, body) => ({ ...body, id: 90, state: 'DRAFT' }));
});

function show(kind, task = planAssistantTask(questions[kind]).task) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    const onEditing = vi.fn();
    const content = editing => <QueryClientProvider client={client}><MemoryRouter>
        <AssistantContentTask kind={kind} task={task} memberId={15} revision={mock.auth.sessionRevision}
            onNavigate={mock.navigate} editing={editing} onEditing={onEditing} />
    </MemoryRouter></QueryClientProvider>;
    const view = render(content(false));
    return { client, ...view, onEditing, setEditing: editing => view.rerender(content(editing)) };
}
const click = name => fireEvent.click(screen.getByRole('button', { name }));
const change = (input, value) => fireEvent.change(input, { target: { value } });

it.each([
    ['feed', '글쓰기', '작성 화면'],
    ['support', '문의하기', '문의 작성 화면'],
])('keeps an existing %s editor mounted after task expiry and blocks all new reads', async (kind, action, title) => {
    const task = planAssistantTask(questions[kind]).task;
    const { client, onEditing, setEditing } = show(kind, task);
    fireEvent.click(await screen.findByText(action));
    expect(onEditing).toHaveBeenLastCalledWith(true);
    const editor = await screen.findByText(title);
    const clock = vi.spyOn(Date, 'now').mockReturnValue(task.expiresAt + 1);
    try {
        setEditing(true);
        expect(screen.getByText(title)).toBe(editor);
        expect(screen.queryByText(action)).not.toBeInTheDocument();
        api.get.mockClear();
        await act(async () => { await client.invalidateQueries(); });
        fireEvent.click(editor);
        expect(onEditing).toHaveBeenLastCalledWith(false);
        setEditing(false);
        expect(screen.queryByText(title)).not.toBeInTheDocument();
        expect(api.get).not.toHaveBeenCalled();
    } finally {
        clock.mockRestore();
    }
});

it('requires a current issued task, matching role, member and session before reading private data', () => {
    show('feed', { kind: 'feed', expiresAt: Date.now() + 60_000 });
    show('support', planAssistantTask(questions.feed).task);
    show('promotion', planAssistantTask(questions.promotion, null, Date.now() - 3600_000).task);
    mock.auth.user.role = 'BUSINESS';
    show('promotion');
    mock.auth.user = { id: 4, role: 'ADMIN' };
    show('support');
    mock.auth.user.id = 15;
    advanceSession();
    show('feed');
    expect(api.get).not.toHaveBeenCalled();
});

it.each(['feed', 'promotion'])('keeps the %s feature gate before the member query', async kind => {
    api.get.mockResolvedValueOnce({ enabled: false });
    show(kind);
    await screen.findByText(/준비하고 있어요/);
    expect(api.get).toHaveBeenCalledTimes(1);
});

it('links only my posts and hands new and existing posts to the editor without saving', async () => {
    show('feed');
    const link = await screen.findByRole('link', { name: post.content });
    expect(link).toHaveAttribute('href', '/feed/posts/' + post.publicId);
    expect(screen.queryByText(/다른 글|삭제 글|초안 글/)).not.toBeInTheDocument();
    click('글쓰기');
    fireEvent.click(await screen.findByText('작성 화면'));
    click('게시물 수정');
    expect(await screen.findByText('수정 화면 23')).toBeInTheDocument();
    fireEvent.click(link);
    expect(mock.navigate).toHaveBeenCalledOnce();
    expect(api.post).not.toHaveBeenCalled();
    expect(api.delete).not.toHaveBeenCalled();
});

it('can select an older post beyond the first five before asking to delete it', async () => {
    const earlier = { ...post, id: 91, content: '이전 게시물' };
    api.get.mockImplementation(async (path, options) => {
        if (path === '/api/feed/config') return { enabled: true };
        if (path === '/api/feed/me/posts') return {
            content: [options.params.page === 0 ? post : earlier], page: { totalElements: 6 },
        };
        if (path === '/api/feed/posts/91') return earlier;
        throw new Error('Unexpected read ' + path);
    });
    show('feed', planAssistantTask('게시물 삭제').task);
    await screen.findByText(post.content);
    fireEvent.click(screen.getByText('2'));
    await screen.findByText(earlier.content);
    expect(screen.queryByText('게시물 수정')).toBeNull();
    click('게시물 삭제');
    expect(api.delete).not.toHaveBeenCalled();
    await act(async () => { await mock.confirm.mock.lastCall[0].onOk(); });
    expect(api.delete).toHaveBeenCalledExactlyOnceWith('/api/feed/posts/91', { params: { expectedRevision: 4 } });
});

it.each(['same', 'changed', 'logout', 'unmount'])('confirms deletion and checks the selected post again (%s)', async mode => {
    const view = show('feed');
    fireEvent.click(await screen.findByText('게시물 삭제'));
    expect(api.delete).not.toHaveBeenCalled();
    const { onOk } = mock.confirm.mock.calls[0][0];
    if (mode === 'changed') detail = { ...post, revision: 5 };
    if (mode === 'logout') detail = Promise.resolve().then(() => { mock.auth.isLoggingOut = true; return post; });
    if (mode === 'unmount') view.unmount();
    await act(async () => { await Promise.all([onOk(), onOk()]); });
    if (mode === 'same') {
        expect(api.delete).toHaveBeenCalledOnce();
        expect(api.delete.mock.calls[0][0]).toBe('/api/feed/posts/23');
        expect(api.delete.mock.calls[0][1].params).toEqual({ expectedRevision: post.revision });
    } else expect(api.delete).not.toHaveBeenCalled();
});

it('keeps support to my inquiries and hides cached results on denied access', async () => {
    const { client } = show('support');
    expect(await screen.findByText('일정 문의')).toBeInTheDocument();
    expect(screen.getByText('답변 완료')).toBeInTheDocument();
    expect(api.get).toHaveBeenCalledWith('/api/inquiries/my', { params: { page: 0, size: 5 }, signal: expect.anything() });
    expect(JSON.stringify(client.getQueriesData({}))).not.toMatch(/다른 계정|전달하지 않을|private@/);
    expect(screen.queryByRole('button', { name: '답변 보기' })).not.toBeInTheDocument();
    expect(screen.getByText('가게 페이지에서 확인해주세요.')).toBeVisible();
    click('문의하기');
    expect(await screen.findByText('문의 작성 화면')).toBeInTheDocument();
    api.get.mockRejectedValueOnce({ status: 403 });
    click('내 문의 새로고침');
    await waitFor(() => expect(screen.queryByText('일정 문의')).not.toBeInTheDocument());
    expect(screen.queryByText('가게 페이지에서 확인해주세요.')).not.toBeInTheDocument();
    expect(api.post).not.toHaveBeenCalled();
});

async function reviewPromotion(task) {
    show('promotion', task);
    change(await screen.findByRole('combobox'), '8');
    change(screen.getByLabelText('알릴 내용'), '금요일에 도예 수업을 열어요.');
    click('초안 만들기');
    expect(api.post).not.toHaveBeenCalled();
    return screen.getByLabelText('본문');
}

it('uses a selected store for a local event draft and saves only the reviewed draft before editing', async () => {
    const body = await reviewPromotion(planAssistantTask('가게 이벤트 문구').task);
    expect(body.value).toContain('모의 공방에서 이벤트를 열어요.');
    expect(body.value).toContain('금요일에 도예 수업을 열어요.');
    expect(body.value).toContain('예약 가능한 시간');
    expect(body.value).not.toMatch(/모의 식당|할인|웨이팅/);
    change(body, '확인한 행사 내용');
    click('임시저장');
    fireEvent.click(await screen.findByText('작성 이어가기'));
    expect(await screen.findByText('소식 편집 90')).toBeInTheDocument();
    expect(api.post).toHaveBeenCalledOnce();
    expect(api.post).toHaveBeenCalledWith('/api/store-news', expect.objectContaining({ storeId: 8, draft: true,
        newsType: 'EVENT', content: '확인한 행사 내용', feedEnabled: false, mediaIds: [], clientRequestId: expect.any(String) }));
});

it.each(['cancel', 'revoked', 'expired', 'mismatch'])('does not open a new promotion on %s', async mode => {
    await reviewPromotion();
    if (mode === 'cancel') click('취소');
    else {
        if (mode === 'revoked') stores = [];
        if (mode === 'expired') api.get.mockImplementationOnce(async () => { advanceSession(); return stores; });
        if (mode === 'mismatch') api.post.mockResolvedValueOnce({ state: 'DRAFT', id: 90, storeId: 11 });
        await act(async () => { click('임시저장'); });
    }
    if (mode !== 'mismatch') expect(api.post).not.toHaveBeenCalled();
    else expect(mock.message.warning).toHaveBeenCalled();
    expect(screen.queryByText('작성 이어가기')).not.toBeInTheDocument();
});

it('reuses one request id on retry and does not submit twice', async () => {
    await reviewPromotion();
    api.post.mockRejectedValueOnce(new Error('Timeout'));
    await act(async () => { click('임시저장'); click('임시저장'); });
    await waitFor(() => expect(mock.message.error).toHaveBeenCalled());
    expect(api.post).toHaveBeenCalledOnce();
    click('임시저장');
    await screen.findByText('작성 이어가기');
    expect(api.post).toHaveBeenCalledTimes(2);
    expect(api.post.mock.calls[1][1].clientRequestId).toBe(api.post.mock.calls[0][1].clientRequestId);
});
