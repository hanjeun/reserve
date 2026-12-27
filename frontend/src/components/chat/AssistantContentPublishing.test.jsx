import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App as AntApp, ConfigProvider } from 'antd';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import api from '../../api/axios';
import { currentSession } from '../../api/sessionScope';
import { planAssistantTask } from '../../utils/assistantTasks';
import AssistantContentTask from './AssistantContentTask';
// 첫 글쓰기에서 연속으로 여는 실제 양식도 다른 검사 의존성과 함께 불러와요.
import '../feed/FeedEditor';
import '../feed/FeedProfileForm';
import '../feed/FeedComposer';

const calls = vi.hoisted(() => ({
    auth: { user: null, isLoggedIn: false, sessionRevision: 0 }, confirm: vi.fn(), navigate: vi.fn(), editing: vi.fn(),
    message: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));
vi.mock('../../api/axios', () => ({ default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() } }));
vi.mock('../../store/useAuthStore', () => ({
    default: Object.assign(pick => pick ? pick(calls.auth) : calls.auth, { getState: () => calls.auth, subscribe: () => () => {} }),
}));
vi.mock('../../hooks/useMessage', () => ({ default: () => calls }));
vi.mock('../common/FormSelect', () => ({ default: ({ id, options, value, onChange }) =>
    <select id={id} value={value ?? ''} onChange={event => onChange(Number(event.target.value) || event.target.value)}>
        <option value="" />{options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select> }));
vi.mock('../feed/FeedItemMenu', () => ({ default: ({ actions }) => actions.filter(Boolean).map(action =>
    <button key={action.key} onClick={action.onClick}>{action.label}</button>) }));

const store = { id: 8, name: '모의 공간', reservationEnabled: true };
const profile = { publicId: '443d982a-e599-4c97-908f-a5add7034179', mine: true, nickname: '테스트 계정', visibility: 'MEMBERS' };
const post = { publicId: '0129b805-47f0-4825-b837-0d529ca22455', id: 23, state: 'PUBLISHED', mine: true,
    content: '테스트 게시물', revision: 4, images: [] };
const image = { id: 201, url: '/mock-picture.png', width: 100, height: 100 };
const notice = { id: 90, storeId: 8, revision: 1, newsType: 'NEWS', state: 'DRAFT', title: '공방 안내',
    content: '모의 수업을 진행해요.', benefitState: 'DRAFT', images: [image] };
const response = { id: 61, memberId: 15, status: 'PENDING', statusDisplayName: '답변 대기' };
let latest, owner, inquiry, news;
beforeEach(() => {
    vi.clearAllMocks();
    latest = post;
    owner = profile;
    inquiry = response;
    news = notice;
    calls.auth = { isLoggedIn: true, sessionRevision: currentSession().epoch, checkAuth: vi.fn(),
        user: { id: 15, role: 'ADMIN', email: 'member@example.invalid', termsAgreed: true } };
    calls.confirm.mockReturnValue({ destroy: vi.fn() });
    api.get.mockImplementation(async path => {
        if (path === '/api/feed/config' || path === '/api/store-news/config') {
            return { enabled: true, imageEnabled: true, benefitApprovalEnabled: true };
        }
        if (path === '/api/feed/me/profile') return owner;
        if (path === '/api/feed/me/posts') return { content: [post], page: { totalElements: 1 } };
        if (path === '/api/feed/posts/23') return latest;
        if (path === '/api/inquiries/my') return { content: [], page: { totalElements: 0 } };
        if (path === '/api/store-news/stores') return [store];
        if (path === '/api/store-news/90') return news;
        throw new Error('Unexpected read ' + path);
    });
    api.post.mockImplementation(async (path, body) => {
        if (path === '/api/feed/posts') return { ...post, content: body.content };
        if (path === '/api/inquiries/preview') return { html: '<!DOCTYPE html><html><body>모의 미리보기</body></html>' };
        if (path === '/api/inquiries') return { ...body, ...inquiry };
        if (path === '/api/store-news') return { ...body, id: 90, state: 'DRAFT', revision: 1 };
        throw new Error('Unexpected write ' + path);
    });
    api.put.mockImplementation(async (path, body) => {
        if (path === '/api/feed/me/profile') {
            owner = { ...profile, ...body };
            return owner;
        }
        if (path === '/api/feed/posts/23') return { ...post, content: body.content, revision: 5 };
        if (path === '/api/store-news/90') return { ...notice, ...body, state: 'PUBLISHED', benefitState: 'PENDING', revision: 2 };
        throw new Error('Unexpected change ' + path);
    });
});

function show(command) {
    const { task } = planAssistantTask(command, { turns: [] });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    const view = render(<QueryClientProvider client={client}><MemoryRouter>
        <ConfigProvider theme={{ token: { motion: false } }}><AntApp>
            <AssistantContentTask kind={task.kind} task={task} memberId={15} revision={calls.auth.sessionRevision}
                onNavigate={calls.navigate} onEditing={calls.editing} />
        </AntApp></ConfigProvider>
    </MemoryRouter></QueryClientProvider>);
    return { client, ...view };
}
const change = (input, value) => fireEvent.change(input, { target: { value } });
const click = async name => fireEvent.click(await screen.findByRole('button', { name }));
async function approval() {
    await waitFor(() => expect(calls.confirm).toHaveBeenCalledOnce());
    return calls.confirm.mock.calls[0][0];
}
const approve = async dialog => act(async () => { dialog.onOk(); dialog.onOk(); });

async function editPost(value) {
    await screen.findByRole('dialog');
    await act(async () => { await vi.dynamicImportSettled(); });
    change(await screen.findByRole('textbox', { name: '게시물 글' }), value);
}

it.each(['approved', 'concurrent'])('confirms the first profile separately from posting (%s)', async mode => {
    owner = null;
    show('피드 작성');
    await screen.findByRole('dialog');
    await act(async () => { await vi.dynamicImportSettled(); });
    change(await screen.findByRole('textbox', { name: '공개 닉네임' }), '테스트 이름');
    await click('저장하고 작성하기');
    const dialog = await approval();
    expect(dialog.title).toBe('게시물에 사용할 프로필을 만들까요?');
    expect(api.put).not.toHaveBeenCalled();
    if (mode === 'concurrent') owner = profile;
    await approve(dialog);
    if (mode === 'approved') {
        await screen.findByRole('textbox', { name: '게시물 글' });
        expect(api.put).toHaveBeenCalledExactlyOnceWith('/api/feed/me/profile', {
            nickname: '테스트 이름', bio: '', visibility: 'PRIVATE', resetPhoto: false, expectedVersion: 'new',
        });
        expect(calls.auth.checkAuth).toHaveBeenCalledExactlyOnceWith(true);
    } else {
        await waitFor(() => expect(calls.message.warning).toHaveBeenCalledOnce());
        expect(api.put).not.toHaveBeenCalled();
    }
    expect(api.post).not.toHaveBeenCalled();
});

it('opens a native feed editor and creates only the explicitly confirmed post', async () => {
    show('피드 작성');
    await editPost('게시를 확인한 문구');
    await click('게시하기');
    const dialog = await approval();
    expect(api.post).not.toHaveBeenCalled();
    expect(dialog.title).toBe('피드에 게시할까요?');
    await approve(dialog);
    await screen.findByText('피드에 게시했어요.');
    expect(api.post).toHaveBeenCalledExactlyOnceWith('/api/feed/posts', expect.objectContaining({
        content: '게시를 확인한 문구', mediaIds: [], draft: false, clientRequestId: expect.any(String),
    }));
});

it.each(['approved', 'revision', 'identity', 'cancel'])('saves the selected post after a second read (%s)', async mode => {
    show('게시물 수정');
    await click('게시물 수정');
    await editPost('최신으로 바꿀 문구');
    await click('수정 저장');
    const dialog = await approval();
    expect(api.put).not.toHaveBeenCalled();
    if (mode === 'revision') latest = { ...post, revision: 5 };
    if (mode === 'identity') owner = { ...profile, nickname: '다른 이름' };
    if (mode === 'cancel') await act(async () => dialog.onCancel());
    else await approve(dialog);
    if (mode === 'approved') {
        await screen.findByText('게시물을 수정했어요.');
        expect(api.put).toHaveBeenCalledExactlyOnceWith('/api/feed/posts/23', expect.objectContaining({
            content: '최신으로 바꿀 문구', revision: 4, draft: false,
        }));
    } else {
        expect(api.put).not.toHaveBeenCalled();
        expect(calls.message.success).not.toHaveBeenCalled();
    }
    expect(api.post).not.toHaveBeenCalled();
});

it.each(['sent', 'email', 'foreign'])('guards the inquiry preview, explicit send and receipt (%s)', async mode => {
    const { client } = show('문의하기');
    change(await screen.findByPlaceholderText('문의 제목을 입력하세요'), '모의 문의');
    change(screen.getByPlaceholderText('문의하실 내용을 자세히 적어주세요.'), '제출할 본문');
    await click('미리보기');
    await screen.findByTitle('발송될 메일 디자인');
    expect(api.post).toHaveBeenCalledOnce();
    expect(api.post.mock.calls[0][0]).toBe('/api/inquiries/preview');
    if (mode === 'email') calls.auth.user.email = 'changed@example.invalid';
    if (mode === 'foreign') inquiry = { ...response, memberId: 42 };
    await click('보내기');
    if (mode === 'sent') {
        expect(await screen.findByText('문의 61번 접수 · 답변 대기')).toBeInTheDocument();
        expect(api.post).toHaveBeenLastCalledWith('/api/inquiries', { title: '모의 문의', category: 'ETC', content: '제출할 본문' });
        expect(calls.message.success).toHaveBeenCalledOnce();
    } else {
        await waitFor(() => expect(calls.message.warning).toHaveBeenCalledOnce());
        expect(calls.message.success).not.toHaveBeenCalled();
        expect(screen.queryByText(/61번 접수/)).toBeNull();
    }
    expect(api.post).toHaveBeenCalledTimes(mode === 'email' ? 1 : 2);
    expect(JSON.stringify(client.getQueriesData({}))).not.toMatch(/example.invalid|제출할 본문/);
});

it.each(['approved', 'stale', 'rejected'])('checks the original promotion draft before applying for a benefit (%s)', async mode => {
    show('가게 홍보 문구');
    change(await screen.findByRole('combobox'), '8');
    change(screen.getByLabelText('알릴 내용'), '체험 안내를 해요.');
    await click('초안 만들기');
    await click('임시저장');
    await click('작성 이어가기');
    await screen.findByRole('textbox', { name: '가게 소식 제목' });
    await click('혜택 신청');
    const dialog = await approval();
    expect(dialog.title).toMatch(/혜택을 신청할까요/);
    expect(api.put).not.toHaveBeenCalled();
    if (mode === 'stale') news = { ...notice, revision: 8 };
    if (mode === 'rejected') await act(async () => dialog.onCancel());
    else await approve(dialog);
    if (mode === 'approved') {
        expect(await screen.findByText('공방 안내 · 혜택 승인 대기')).toBeInTheDocument();
        expect(api.put).toHaveBeenCalledExactlyOnceWith('/api/store-news/90', expect.objectContaining({
            storeId: 8, revision: 1, mediaIds: [201], draft: false, feedEnabled: false, benefitRequested: true,
        }));
    } else expect(api.put).not.toHaveBeenCalled();
});
