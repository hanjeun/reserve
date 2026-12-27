import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { advanceSession, currentSession } from '../../api/sessionScope';
import { chatKeys } from '../../hooks/queryKeys';
import storeService from '../../services/storeService';
import chatService from '../../services/chatService';
import storeNewsService from '../../services/storeNewsService';
import { planAssistantTask } from '../../utils/assistantTasks';
import AssistantOwnerContent from './AssistantOwnerContent';

const mock = vi.hoisted(() => ({ auth: {}, navigate: vi.fn(), confirm: vi.fn(), edit: vi.fn(), plan: {},
    message: { error: vi.fn(), warning: vi.fn(), success: vi.fn() } }));
vi.mock('../../api/axios', () => ({ default: {} }));
vi.mock('../../hooks/useMessage', () => ({ default: () => mock }));
vi.mock('../../hooks/useMemberPlan', () => ({ default: () => mock.plan }));
vi.mock('../../store/useAuthStore', () => ({ default: Object.assign(pick => pick(mock.auth), {
    getState: () => mock.auth, subscribe: () => () => {},
}) }));
vi.mock('../../services/storeService', () => ({ default: { getMyStores: vi.fn() } }));
vi.mock('../../services/storeNewsService', () => ({ default: { config: vi.fn(), stores: vi.fn(), mine: vi.fn(), detail: vi.fn(),
    create: vi.fn(), update: vi.fn(), remove: vi.fn() } }));
vi.mock('../../services/chatService', () => ({ default: {
    getStoreIntro: vi.fn(), listStoreInbox: vi.fn(), saveStoreIntro: vi.fn(), setStoreAutoReply: vi.fn(),
    getStoreAiKnowledge: vi.fn(), saveStoreAiKnowledge: vi.fn(), sendStore: vi.fn(), previewStoreFaq: vi.fn(),
} }));
vi.mock('../../services', async () => ({ chatService: (await import('../../services/chatService')).default }));
vi.mock('../feed/FeedItemMenu', () => ({ default: ({ actions }) =>
    actions.filter(Boolean).map(action => <button key={action.key} onClick={action.onClick}>{action.label}</button>) }));
vi.mock('../common/FormModal', async original => ({ ...await original(), default: ({ children, open, onClose }) =>
    open && <div role="dialog">{children}<button onClick={onClose}>닫기</button></div> }));
vi.mock('./ChatIntroPreview', () => ({ default: ({ name, notice }) => <p>{name} · {notice}</p> }));
vi.mock('../store-news/StoreNewsEditor', () => ({ default: ({ open, newsId, initialStoreId, onSaved, onClose }) =>
    open && <div role="dialog">
        <p>{initialStoreId}번 가게 · {newsId ? newsId + '번 수정' : '소식 등록'}</p>
        <button onClick={onClose}>닫기</button>
        <button onClick={() => onSaved({ storeId: initialStoreId, state: 'PUBLISHED', benefitState: 'PENDING' })}>혜택 신청</button>
    </div> }));

const owner = { id: 50, ownerId: 2, name: '연습 식당', publicId: 'abcde123-0000-4000-8000-123456789abc',
    personalRegistration: false, status: 'ACTIVE', phone: '비공개 연락처' };
const article = { id: 7, storeId: 50, revision: 3, title: '점심 소식', newsType: 'NEWS', state: 'PUBLISHED',
    benefitState: 'PENDING', content: '제목만 가져와요' };
const items = [{ question: '주차 가능한가요?', answer: '뒤편에 주차장이 있어요.' }];

beforeEach(() => {
    vi.resetAllMocks();
    mock.auth = { isLoggedIn: true, user: { role: 'ADMIN', id: 2 }, sessionRevision: currentSession().epoch };
    mock.plan = { data: { business: true, pro: true, unlimitedStoreRegistration: true, canPreviewStoreFaq: true } };
    mock.confirm.mockReturnValue({});
    storeService.getMyStores.mockResolvedValue([owner]);
    storeNewsService.config.mockResolvedValue({ enabled: true });
    storeNewsService.stores.mockResolvedValue([{ id: owner.id, name: owner.name }]);
    storeNewsService.mine.mockResolvedValue({ content: [article], page: { totalElements: 1 } });
    storeNewsService.detail.mockResolvedValue(article);
    chatService.getStoreIntro.mockResolvedValue({ notice: '오늘 정상 영업해요.', items: [] });
    chatService.getStoreAiKnowledge.mockResolvedValue({ revision: 'before', items: [] });
    chatService.saveStoreAiKnowledge.mockResolvedValue({ revision: 'after', items });
});
afterEach(() => {
    expect(chatService.sendStore).not.toHaveBeenCalled();
    expect(chatService.listStoreInbox).not.toHaveBeenCalled();
    expect(chatService.previewStoreFaq).not.toHaveBeenCalled();
    expect(chatService.setStoreAutoReply).not.toHaveBeenCalled();
    expect(chatService.saveStoreIntro).not.toHaveBeenCalled();
    expect(storeNewsService.create).not.toHaveBeenCalled();
    expect(storeNewsService.update).not.toHaveBeenCalled();
    vi.restoreAllMocks();
    advanceSession();
});

function show(question, task = planAssistantTask(question)?.task) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    const card = editing => <QueryClientProvider client={client}><MemoryRouter>
        <AssistantOwnerContent kind={task.kind} task={task} memberId={2} revision={mock.auth.sessionRevision}
            onNavigate={mock.navigate} editing={editing} onEditing={mock.edit} />
    </MemoryRouter></QueryClientProvider>;
    const view = render(card(false));
    return { client, ...view, task, setEditing: value => view.rerender(card(value)) };
}
const click = name => fireEvent.click(screen.getByRole('button', { name }));

it('uses the original editor for the selected store and distinguishes submission from approval', async () => {
    const { client } = show('가게 소식 작성');
    fireEvent.click(await screen.findByText('가게 소식 작성'));
    expect(await screen.findByText('50번 가게 · 소식 등록')).toBeInTheDocument();
    expect(mock.edit).toHaveBeenLastCalledWith(true);
    click('혜택 신청');
    expect(mock.edit).toHaveBeenLastCalledWith(false);
    expect(screen.getByText(/관리자 승인을 기다리고 있어요/)).toBeInTheDocument();
    expect(screen.getByText('가게 소식 관리')).toHaveAttribute('href', '/business?tab=news&newsStore=50');
    expect(JSON.stringify(client.getQueriesData({}))).not.toMatch(/비공개 연락처|제목만 가져와요/);
    expect(storeNewsService.remove).not.toHaveBeenCalled();
});

it('keeps the original news edit session mounted when the assistant task expires', async () => {
    const { task, setEditing } = show('내 가게 소식 수정');
    fireEvent.click(await screen.findByText('소식 수정'));
    const editor = await screen.findByText('50번 가게 · 7번 수정');
    vi.spyOn(Date, 'now').mockReturnValue(task.expiresAt + 1);
    setEditing(true);
    expect(screen.getByText('50번 가게 · 7번 수정')).toBe(editor);
    expect(screen.queryByText('소식 삭제')).not.toBeInTheDocument();
    click('닫기');
    expect(mock.edit).toHaveBeenLastCalledWith(false);
    setEditing(false);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

it.each(['unchanged', 'changed', 'conflict', 'moved', 'logout', 'unmount'])('checks news before one confirmed delete (%s)', async mode => {
    const { unmount } = show('우리 가게 소식 삭제');
    fireEvent.click(await screen.findByText('소식 삭제'));
    expect(storeNewsService.remove).not.toHaveBeenCalled();
    const { onOk } = mock.confirm.mock.calls[0][0];
    if (mode === 'changed') storeNewsService.detail.mockResolvedValue({ ...article, revision: 4 });
    if (mode === 'conflict') storeNewsService.remove.mockRejectedValueOnce({ status: 409 });
    if (mode === 'moved') storeNewsService.detail.mockResolvedValue({ ...article, storeId: 123 });
    if (mode === 'logout') storeNewsService.detail.mockImplementationOnce(async () => { advanceSession(); return article; });
    if (mode === 'unmount') unmount();
    await act(async () => { await Promise.all([onOk(), onOk()]); });
    if (mode === 'unchanged') {
        expect(storeNewsService.remove).toHaveBeenCalledExactlyOnceWith(article.id, undefined, article.revision);
        expect(await screen.findByText('가게 소식을 삭제했어요.')).toBeInTheDocument();
    } else if (mode === 'conflict') {
        expect(storeNewsService.remove).toHaveBeenCalledExactlyOnceWith(article.id, undefined, article.revision);
        expect(mock.message.warning).toHaveBeenCalledWith('가게 소식이 달라졌어요. 다시 확인해 주세요.');
        expect(screen.queryByText('가게 소식을 삭제했어요.')).toBeNull();
        expect(storeNewsService.mine).toHaveBeenCalledTimes(2);
    } else expect(storeNewsService.remove).not.toHaveBeenCalled();
});

it('never offers edits for a hidden post or creates news at an ineligible store', async () => {
    storeNewsService.mine.mockResolvedValue({ content: [{ ...article, state: 'HIDDEN' }] });
    storeNewsService.stores.mockResolvedValue([]);
    show('가게 소식 관리');
    await screen.findByText(article.title);
    expect(screen.queryByText('소식 수정')).not.toBeInTheDocument();
    expect(screen.queryByText('가게 소식 작성')).not.toBeInTheDocument();
});

it('preserves the owner-only classification boundary without opening private conversations', async () => {
    show('가게 문의 분류');
    expect(await screen.findByText(/답변이 필요한 문의/)).toBeInTheDocument();
    expect(chatService.getStoreAiKnowledge).not.toHaveBeenCalled();
    expect(chatService.getStoreIntro).not.toHaveBeenCalled();
    expect(screen.getByText('채팅 관리')).toHaveAttribute('href', '/business?tab=chat-intro&chatIntroStore=50');
    expect(screen.getByText('가게 AI 답변')).toHaveAttribute('href', '/business?tab=ai-support&aiSupportStore=50');
});

it('shows the public intro on request without enabling support actions for an unentitled admin', async () => {
    mock.plan.data.canPreviewStoreFaq = false;
    show('내 가게 자동 답변 설정');
    await screen.findByText(/편집할 권한이 없어요/);
    expect(screen.queryByText('답변 자료 편집')).not.toBeInTheDocument();
    click('첫 안내 미리보기');
    expect(await screen.findByText('연습 식당 · 오늘 정상 영업해요.')).toBeInTheDocument();
    expect(chatService.getStoreAiKnowledge).not.toHaveBeenCalled();
});

it('saves only the reviewed FAQ pairs using the existing editor and revision', async () => {
    const { client } = show('가게 AI 답변');
    fireEvent.click(await screen.findByText('답변 자료 편집'));
    await waitFor(() => expect(chatService.getStoreAiKnowledge).toHaveBeenCalledOnce());
    await act(async () => { await vi.dynamicImportSettled(); });
    fireEvent.click(await screen.findByRole('button', { name: '질문 추가' }));
    fireEvent.change(screen.getByLabelText('질문 1'), { target: { value: items[0].question } });
    fireEvent.change(screen.getByLabelText('답변 1'), { target: { value: items[0].answer } });
    expect(chatService.saveStoreAiKnowledge).not.toHaveBeenCalled();
    expect(screen.queryByLabelText('고객 자동 답변')).not.toBeInTheDocument();
    click('저장하기');
    await waitFor(() => expect(chatService.saveStoreAiKnowledge).toHaveBeenCalledExactlyOnceWith(50, { revision: 'before', items }));
    await waitFor(() => expect(client.getQueryData(chatKeys.storeAiKnowledge(mock.auth.sessionRevision, 50))).toEqual({ revision: 'after', items }));
});

it('fails closed if the server returns an unexpected business-only automatic reply option', async () => {
    chatService.getStoreAiKnowledge.mockResolvedValueOnce({ revision: 'owner', items: [], autoReplyEnabled: true });
    show('가게 AI 답변');
    fireEvent.click(await screen.findByText('답변 자료 편집'));
    await screen.findByRole('alert');
    expect(screen.queryByLabelText('고객 자동 답변')).not.toBeInTheDocument();
    expect(chatService.saveStoreAiKnowledge).not.toHaveBeenCalled();
});

it('rejects a different owner before reading the selected store’s news', async () => {
    storeService.getMyStores.mockResolvedValue([{ ...owner, ownerId: 9 }]);
    show('가게 소식 관리');
    await screen.findByRole('alert');
    expect(storeNewsService.mine).not.toHaveBeenCalled();
    expect(storeNewsService.remove).not.toHaveBeenCalled();
});
