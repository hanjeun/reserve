import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { currentSession } from '../../api/sessionScope';
import { planAssistantTask } from '../../utils/assistantTasks';
import api from '../../api/axios';
import AssistantTask from './AssistantTask';

const state = vi.hoisted(() => ({}));
vi.mock('../../store/useAuthStore', () => ({ default: { getState: () => state } }));
vi.mock('../../api/axios', () => ({ default: { get: vi.fn(), put: vi.fn(), post: vi.fn() } }));
const current = 'ea42f6f9-6a3c-4f39-8254-8b34f2601605';
const store = { publicId: current, name: '가상 가게', id: 21, reservationEnabled: true, noShowDeposit: 0 };
const watch = '내일 오후 7시부터 8시 사이에 이 가게 두 자리 나면 예약해줘. 예약금 없는 경우만.';
let client;
beforeEach(() => {
    vi.resetAllMocks();
    Object.assign(state, { user: { id: 4, role: 'ADMIN' }, isLoggedIn: true, sessionRevision: currentSession().epoch });
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});
afterEach(() => { cleanup(); client.clear(); });

function mount(text, modify = value => value) {
    const review = vi.fn();
    const task = modify(planAssistantTask(text, { current, turns: [] }).task);
    render(<MemoryRouter><QueryClientProvider client={client}>
        <AssistantTask task={task} memberId={4} revision={currentSession().epoch} onNavigate={vi.fn()} review={review} />
    </QueryClientProvider></MemoryRouter>);
    return { task, review };
}

it('offers only the earliest matching zero-deposit booking and never sends a create request', async () => {
    api.get.mockResolvedValueOnce(store).mockResolvedValueOnce([
        { time: '19:00', remainingCapacity: 1, available: true }, { time: '19:30', remainingCapacity: 2, available: true },
    ]);
    const { task, review } = mount(watch);
    const button = await screen.findByRole('button', { name: '19:30 예약 조건 검토' });
    expect(review).not.toHaveBeenCalled();
    fireEvent.click(button);
    expect(review).toHaveBeenCalledWith(task, '19:30');
    expect(api.post).not.toHaveBeenCalled();
});

it('does not continue checking when a deposit applies', async () => {
    api.get.mockResolvedValueOnce({ ...store, noShowDeposit: 4000 });
    mount(watch);
    expect(await screen.findByText(/조건을 확인할 수 없어/)).toBeVisible();
    expect(api.get).toHaveBeenCalledTimes(1);
    expect(api.post).not.toHaveBeenCalled();
});

it('lets the customer stop a foreground watch without submitting anything', async () => {
    api.get.mockResolvedValueOnce(store).mockResolvedValueOnce([]);
    mount(watch);
    fireEvent.click(await screen.findByRole('button', { name: '빈자리 계속 확인' }));
    fireEvent.click(screen.getByRole('button', { name: '확인 중지' }));
    expect(screen.getByRole('button', { name: '빈자리 계속 확인' })).toBeVisible();
    expect(api.post).not.toHaveBeenCalled();
});

it('rejects replayed tasks and a different session before any lookup', () => {
    mount(watch, task => ({ ...task }));
    expect(screen.getByText(/확인 시간이 지났어요/)).toBeVisible();
    state.user.id = 10;
    mount('이 가게 찜해줘');
    expect(api.get).not.toHaveBeenCalled();
});

it.each([['찜해줘', true], ['찜 해제해줘', false]])('sends %s as an explicit state, once', async (text, selected) => {
    api.get.mockResolvedValueOnce(store);
    api.put.mockResolvedValueOnce({ favorite: selected });
    mount(text);
    const button = await screen.findByRole('button', { name: /가상 가게/ });
    expect(api.put).not.toHaveBeenCalled();
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
    expect(api.put).toHaveBeenCalledWith('/api/favorites/status/21', null, { params: { selected } });
    expect(api.post).not.toHaveBeenCalled();
});
