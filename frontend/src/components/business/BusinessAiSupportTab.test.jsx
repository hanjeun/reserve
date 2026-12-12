import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { App } from 'antd';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import BusinessAiSupportTab from './BusinessAiSupportTab';

const state = vi.hoisted(() => ({ plan: {}, preview: vi.fn(), knowledge: vi.fn(), save: vi.fn(), toggle: vi.fn() }));
vi.mock('../../hooks/useMemberPlan', () => ({ default: () => state.plan }));
vi.mock('../../hooks', async original => ({
    ...await original(),
    useMyStores: () => ({ stores: [{ id: 31, name: '합성 가게' }], loading: false }),
}));
vi.mock('../../services', async original => ({
    ...await original(), chatService: { previewStoreFaq: state.preview, getStoreAiKnowledge: state.knowledge, saveStoreAiKnowledge: state.save,
        setStoreAutoReply: state.toggle },
}));

beforeEach(() => {
    state.plan = { data: { business: true, pro: true } };
    state.preview.mockReset();
    state.save.mockReset();
    state.toggle.mockReset();
    state.knowledge.mockReset().mockResolvedValue({ revision: 'initial', items: [] });
});
function show() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(<MemoryRouter><App><QueryClientProvider client={client}><BusinessAiSupportTab /></QueryClientProvider></App></MemoryRouter>);
}

it('선택한 가게의 질문을 직접 제출할 때만 공개 출처를 조회해요', async () => {
    const sourceUrl = '/business?tab=chat-intro&chatIntroStore=31';
    state.preview.mockResolvedValue({ question: '주차', answer: '2시간 무료예요.', sourceUrl });
    show();
    const question = await screen.findByRole('textbox', { name: '미리 볼 질문' });
    fireEvent.change(question, { target: { value: '주차2시간 무료인가요?' } });
    expect(state.preview).not.toHaveBeenCalled();
    expect(screen.getByRole('link', { name: '가게 FAQ 관리' })).toHaveAttribute('href', sourceUrl);
    fireEvent.click(screen.getByRole('button', { name: '답변 미리보기' }));
    expect(await screen.findByText('2시간 무료예요.')).toBeInTheDocument();
    expect(state.preview).toHaveBeenCalledExactlyOnceWith(31, '주차2시간 무료인가요?');
    expect(screen.getByRole('link', { name: '답변 출처 보기' })).toHaveAttribute('href', sourceUrl);
});

it('같은 화면에서 문답을 저장한 뒤 미리보기로 그 가게의 답을 확인해요', async () => {
    const items = [{ question: '반려견 동반', answer: '소형견은 입장할 수 있어요.' }];
    state.save.mockResolvedValue({ revision: 'saved', items });
    state.preview.mockResolvedValue(items[0]);
    show();
    const editor = await screen.findByRole('form', { name: '답변 자료' });
    const conversation = screen.getByRole('region', { name: 'AI 대화 미리보기' });
    expect(editor.nextElementSibling).toBe(conversation);
    expect(screen.getByRole('radio', { name: '답변 자료' })).toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: '질문 추가' }));
    fireEvent.change(screen.getByRole('textbox', { name: '질문 1' }), { target: { value: items[0].question } });
    fireEvent.change(screen.getByRole('textbox', { name: '답변 1' }), { target: { value: items[0].answer } });
    fireEvent.click(screen.getByRole('button', { name: '저장하기' }));
    expect(await screen.findByText('답변 자료를 저장했어요.')).toBeInTheDocument();
    expect(state.save).toHaveBeenCalledExactlyOnceWith(31, { revision: 'initial', items });
    fireEvent.click(screen.getByRole('radio', { name: 'AI 대화' }));
    const preview = screen.getByRole('textbox', { name: '미리 볼 질문' });
    fireEvent.change(preview, { target: { value: '강아지 같이 가도 돼요?' } });
    fireEvent.keyDown(preview, { key: 'Enter' });
    expect(await screen.findByText(items[0].answer, { selector: 'p' })).toBeInTheDocument();
});

it('요금제 기능이 꺼져 있으면 질문 입력과 초안 조회를 제공하지 않아요', () => {
    state.plan = { data: null };
    show();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(state.knowledge).not.toHaveBeenCalled();
    expect(state.preview).not.toHaveBeenCalled();
});

it('근거 없는 질문은 직접 확인하도록 안내하고 자동 답변을 별도로 켤 수 있어요', async () => {
    const knowledge = { revision: 'saved', items: [{ question: '주차', answer: '건물 뒤편이에요.' }], autoReplyEnabled: false };
    state.knowledge.mockResolvedValue(knowledge);
    state.preview.mockResolvedValue(null);
    state.toggle.mockResolvedValue({ ...knowledge, autoReplyEnabled: true });
    show();
    const toggle = await screen.findByRole('switch', { name: '고객 자동 답변' });
    expect(toggle).not.toBeChecked();
    fireEvent.click(toggle);
    expect(await screen.findByText('고객 자동 답변을 켰어요.')).toBeInTheDocument();
    expect(toggle).toBeChecked();
    expect(state.toggle).toHaveBeenCalledExactlyOnceWith(31, true);
    const preview = screen.getByRole('textbox', { name: '미리 볼 질문' });
    fireEvent.change(preview, { target: { value: '영업시간은 언제인가요?' } });
    fireEvent.keyDown(preview, { key: 'Enter' });
    expect(await screen.findByText('영업시간은 언제인가요?')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: '대화 미리보기 초기화' })).toBeEnabled();
    expect(screen.queryByText('AI 답변', { exact: true })).not.toBeInTheDocument();
    expect(screen.queryByText(/사장님 확인/)).not.toBeInTheDocument();
    expect(screen.getByText('사장님이 직접 확인할 문의예요.')).toBeInTheDocument();
});
