import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import BusinessAiSupportTab from './BusinessAiSupportTab';

const state = vi.hoisted(() => ({ plan: {}, preview: vi.fn() }));
vi.mock('../../hooks/useMemberPlan', () => ({ default: () => state.plan }));
vi.mock('../../hooks', async original => ({
    ...await original(),
    useMyStores: () => ({ stores: [{ id: 31, name: '합성 가게' }], loading: false }),
}));
vi.mock('../../services', async original => ({
    ...await original(), chatService: { previewStoreFaq: state.preview },
}));

beforeEach(() => {
    state.plan = { data: { business: true, pro: true } };
    state.preview.mockReset();
});
function show() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(<MemoryRouter><QueryClientProvider client={client}><BusinessAiSupportTab /></QueryClientProvider></MemoryRouter>);
}

it('선택한 가게의 질문을 직접 제출할 때만 공개 출처를 조회해요', async () => {
    const sourceUrl = '/business?tab=chat-intro&chatIntroStore=31';
    state.preview.mockResolvedValue({ question: '주차', answer: '2시간 무료예요.', sourceUrl });
    show();
    const question = screen.getByRole('textbox', { name: '미리 볼 질문' });
    fireEvent.change(question, { target: { value: '주차2시간 무료인가요?' } });
    expect(state.preview).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '답변 미리보기' }));
    expect(await screen.findByText('2시간 무료예요.')).toBeInTheDocument();
    expect(state.preview).toHaveBeenCalledExactlyOnceWith(31, '주차2시간 무료인가요?');
    expect(screen.getByRole('link', { name: '답변 출처 보기' })).toHaveAttribute('href', sourceUrl);
});

it('요금제 기능이 꺼져 있으면 질문 입력과 초안 조회를 제공하지 않아요', () => {
    state.plan = { data: null };
    show();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(state.preview).not.toHaveBeenCalled();
});
