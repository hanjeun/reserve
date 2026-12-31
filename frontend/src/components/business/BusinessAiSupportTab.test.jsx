import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App } from 'antd';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import BusinessAiSupportTab from './BusinessAiSupportTab';

const state = vi.hoisted(() => ({ plan: {}, preview: vi.fn(), knowledge: vi.fn(), save: vi.fn(), toggle: vi.fn() }));
vi.mock('../../hooks/useMemberPlan', () => ({ default: () => state.plan }));
vi.mock('../../hooks', async original => ({
    ...await original(),
    useMyStores: () => ({ stores: state.stores, loading: false }),
}));
vi.mock('../../services', async original => ({
    ...await original(), chatService: { previewStoreFaq: state.preview, getStoreAiKnowledge: state.knowledge, saveStoreAiKnowledge: state.save,
        setStoreAutoReply: state.toggle },
}));

beforeEach(() => {
    state.stores = [{ id: 31, name: '합성 가게' }];
    state.plan = { data: { business: true, pro: true } };
    state.preview.mockReset();
    state.save.mockReset();
    state.toggle.mockReset();
    state.knowledge.mockReset().mockResolvedValue({ revision: 'initial', items: [] });
});
function show() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const page = () => <MemoryRouter><App><QueryClientProvider client={client}><BusinessAiSupportTab /></QueryClientProvider></App></MemoryRouter>;
    const { rerender } = render(page());
    return () => rerender(page());
}

it('요금제 확인 중에는 편집기 골격을 표시하고, 가게 변경 메뉴는 선택 즉시 자료를 다시 불러와요', async () => {
    state.stores.push({ id: 32, name: '두 번째 가게' });
    state.plan = { isPending: true };
    const update = show();
    expect(screen.getByRole('status', { name: '답변 자료를 불러오는 중' })).toHaveAttribute('aria-busy', 'true');
    expect(state.knowledge).not.toHaveBeenCalled();
    state.plan = { data: { business: true, pro: true } };
    update();
    const store = await screen.findByRole('button', { name: 'AI 답변을 관리할 가게' });
    expect(store).toHaveTextContent('합성 가게');
    fireEvent.click(store);
    fireEvent.click(await screen.findByRole('menuitemradio', { name: '두 번째 가게' }));
    await waitFor(() => expect(state.knowledge).toHaveBeenLastCalledWith(32, expect.any(AbortSignal)));
    expect(screen.queryByRole('dialog', { name: '필터' })).toBeNull();
});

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

it('질문을 저장된 문구로 돌려놓으면 공백과 응답 키 순서 차이만으로 저장을 요청하지 않아요', async () => {
    state.knowledge.mockResolvedValue({ revision: 'initial', items: [{ answer: '10시예요.', question: '개점  시간' }] });
    show();
    const question = await screen.findByRole('textbox', { name: '질문 1' });
    const save = screen.getByRole('button', { name: '저장하기' });
    expect(save).toBeDisabled();
    fireEvent.change(question, { target: { value: '마감 시간' } });
    expect(save).toBeEnabled();
    fireEvent.change(question, { target: { value: '개점 시간' } });
    expect(save).toBeDisabled();
    expect(state.save).not.toHaveBeenCalled();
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

it('요금제 확인이 실패하면 이전 프로 정보로 답변 자료를 요청하지 않아요', () => {
    const refetch = vi.fn();
    state.plan = { ...state.plan, isError: true, error: new Error('offline'), refetch };
    show();
    expect(state.knowledge).not.toHaveBeenCalled();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '다시 불러오기' }));
    expect(refetch).toHaveBeenCalledTimes(1);
});

it('요금제를 다시 확인하는 동안 문답을 숨기고 복구 후 입력을 유지해요', async () => {
    const rerender = show();
    fireEvent.click(await screen.findByRole('button', { name: '질문 추가' }));
    fireEvent.change(screen.getByRole('textbox', { name: '질문 1' }), { target: { value: '운영 시간' } });
    state.plan = { ...state.plan, isError: true, error: new Error('offline'), refetch: vi.fn() };
    rerender();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '다시 불러오기' })).toBeEnabled();
    state.plan = { data: { business: true, pro: true } };
    rerender();
    expect(await screen.findByRole('textbox', { name: '질문 1' })).toHaveValue('운영 시간');
    expect(state.save).not.toHaveBeenCalled();
});

it('무료 사업자는 가게 자료를 열지 않고 요금제 관리로 이동해요', async () => {
    state.plan = { data: { business: true, pro: false, storeLimit: 5, freeStoreLimit: 5, proStoreLimit: 20,
        offer: { monthlyPriceDraftWon: 9900 } } };
    show();
    fireEvent.click(screen.getByRole('button', { name: '플랜 보기' }));
    fireEvent.click(await screen.findByRole('button', { name: '결제 안내 보기' }));
    expect(await screen.findByRole('link', { name: '요금제 관리로 이동' })).toHaveAttribute('href', '/my-page#plan');
    expect(state.knowledge).not.toHaveBeenCalled();
});

it.each([
    { business: true, pro: true, unlimitedStoreRegistration: true },
    { business: true, pro: false, unlimitedStoreRegistration: true },
    { business: true, pro: true, canPreviewStoreFaq: false },
    { business: false, pro: true },
])('미리보기 권한이 없으면 자료 조회와 결제 유도를 하지 않아요 %o', data => {
    state.plan = { data };
    show();
    expect(screen.queryByRole('button', { name: '플랜 보기' })).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(state.knowledge).not.toHaveBeenCalled();
});

it('서버에서 허용한 로컬 관리자는 발송 설정 없이 답변을 미리 볼 수 있어요', async () => {
    state.plan = { data: { business: true, pro: true, unlimitedStoreRegistration: true, canPreviewStoreFaq: true } };
    show();
    expect(await screen.findByRole('textbox', { name: '미리 볼 질문' })).toBeInTheDocument();
    expect(screen.queryByRole('switch', { name: '고객 자동 답변' })).not.toBeInTheDocument();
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
