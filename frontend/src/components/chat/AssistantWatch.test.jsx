import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { currentSession } from '../../api/sessionScope';
import { planAssistantTask } from '../../utils/assistantTasks';
import api from '../../api/axios';
import AssistantTask from './AssistantTask';
import { WatchStatus } from './AssistantWatch';

const auth = vi.hoisted(() => ({}));
vi.mock('../../store/useAuthStore', () => ({ default: Object.assign(fn => fn(auth), { getState: () => auth }) }));
vi.mock('../../api/axios', () => ({ default: { get: vi.fn(), post: vi.fn(), delete: vi.fn() } }));
const current = 'ea42f6f9-6a3c-4f39-8254-8b34f2601605';
const store = { publicId: current, name: '가상 가게', id: 21, reservationEnabled: true, noShowDeposit: 0 };
const sample = '내일 오후 7시부터 8시 사이에 이 가게 두 자리 나면 자동 예약해줘. 예약금 없는 경우만.';
const path = '/api/ai/reservation-watch';
const revision = currentSession().epoch;
let client, task, status, consent;
function mount(showTask = true) {
    return render(<MemoryRouter><QueryClientProvider client={client}>
        {showTask && <AssistantTask task={task} memberId={4} revision={revision} localAutomation onNavigate={vi.fn()} review={vi.fn()} />}
        <WatchStatus memberId={4} revision={revision} onNavigate={vi.fn()} />
    </QueryClientProvider></MemoryRouter>);
}

beforeEach(() => {
    vi.resetAllMocks();
    Object.assign(auth, { user: { id: 4, role: 'ADMIN' }, isLoggedIn: true, sessionRevision: revision });
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    task = planAssistantTask(sample, { current, turns: [] }).task;
    consent = { enabled: false };
    status = { state: 'IDLE' };
    api.get.mockImplementation(async url => {
        if (url === path) return status;
        if (url.includes('/notices/')) return consent;
        if (url.includes('/availability')) return [];
        if (url.includes(current)) return store;
        throw new Error('Unexpected request');
    });
    api.post.mockImplementation(async (url, body) => {
        status = { ...body, state: 'WAITING' };
        return status;
    });
    api.delete.mockImplementation(async () => {
        status = { ...status, state: 'CANCELLED' };
        return status;
    });
});
afterEach(() => { cleanup(); client.clear(); });

async function openApproval() {
    const button = await screen.findByRole('button', { name: '자동 신청 설정' });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    return screen.findByRole('button', { name: /한 번 자동 신청/ });
}

const press = name => fireEvent.click(screen.getByRole('button', { name }));
const change = (name, value) => fireEvent.change(screen.getByRole('textbox', { name }), { target: { value } });
async function edit() {
    press('조건 수정');
    await act(async () => { await vi.dynamicImportSettled(); });
    return screen.findByRole('textbox', { name: '시작 시각' });
}

it('자동 신청 조건을 수정하면 예약 안내를 다시 읽고 새 동의가 있어야 한 번 신청해요', async () => {
    consent = { enabled: true, version: 'one', hash: 'a'.repeat(64), details: {} };
    mount();
    const original = await openApproval();
    for (const box of await screen.findAllByRole('checkbox')) fireEvent.click(box);
    await waitFor(() => expect(original).toBeEnabled());
    const start = await edit();
    change('시작 시각', '24:00');
    change('인원(명)', '21');
    press('조건 확인');
    expect(await screen.findByText('18:00처럼 입력해 주세요.')).toBeVisible();
    expect(start).toHaveFocus();
    expect(screen.getByText('1명부터 20명까지 입력해 주세요.')).toBeVisible();
    change('시작 시각', '19:15');
    change('인원(명)', '3');
    consent = { ...consent, version: 'two', hash: 'b'.repeat(64) };
    press('조건 확인');
    const submit = await screen.findByRole('button', { name: /한 번 자동 신청/ });
    await waitFor(() => expect(api.get.mock.calls.filter(([url]) => url.includes('/notices/'))).toHaveLength(2));
    expect(screen.getByText(/19:15 이상 20:00 미만 · 3명/)).toBeVisible();
    expect(api.post).not.toHaveBeenCalled();
    expect(submit).toBeDisabled();
    for (const box of await screen.findAllByRole('checkbox')) {
        expect(box).not.toBeChecked();
        fireEvent.click(box);
    }
    await waitFor(() => expect(submit).toBeEnabled());
    fireEvent.click(submit);
    fireEvent.click(submit);
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
    expect(api.post.mock.calls[0][1]).toMatchObject({
        ...task.watch, from: '19:15', guests: 3, storeId: 21, memberId: 4, publicId: current,
        expiresAt: task.expiresAt, applyOnceWithoutDeposit: true,
        legalConsent: { conditionsAccepted: true, privacyAccepted: true, version: 'two', noticeHash: consent.hash },
    });
    expect(task.watch).toMatchObject({ from: '19:00', guests: 2 });
});

it('수정 중 이전 조회를 취소하고 늦게 도착한 빈자리로 조건 검토를 덮어쓰지 않아요', async () => {
    mount();
    const confirm = await openApproval();
    await waitFor(() => expect(confirm).toBeEnabled());
    await edit();
    change('인원(명)', '3');
    let signal, finish;
    api.get.mockResolvedValueOnce(store).mockImplementationOnce((url, config) => new Promise(resolve => {
        signal = config.signal;
        finish = resolve;
    }));
    press('조건 확인');
    await waitFor(() => expect(signal?.aborted).toBe(false));
    await edit();
    await waitFor(() => expect(signal.aborted).toBe(true));
    expect(screen.getByRole('textbox', { name: '인원(명)' })).toHaveValue('3');
    change('인원(명)', '4');
    api.get.mockResolvedValueOnce({ ...store, noShowDeposit: 5000 });
    press('조건 확인');
    expect(await screen.findByRole('alert')).toHaveTextContent('예약금과 신청 조건');
    await act(async () => finish([{ time: '19:30', available: true, remainingCapacity: 4 }]));
    expect(screen.queryByRole('button', { name: /한 번 자동 신청/ })).toBeNull();
    expect(api.post).not.toHaveBeenCalled();
});

it('수정을 취소하면 기존 조건이 남고 뒤로 가기 캐시에서 복귀하면 신청 전 다시 확인해요', async () => {
    mount();
    const original = await openApproval();
    await waitFor(() => expect(original).toBeEnabled());
    await edit();
    change('시작 시각', '18:00');
    expect(screen.getByRole('button', { name: '수정 취소' }).nextElementSibling).toBe(screen.getByRole('button', { name: '조건 확인' }));
    press('수정 취소');
    await waitFor(() => expect(screen.getByRole('button', { name: /한 번 자동 신청/ })).toBeEnabled());
    const start = await edit();
    expect(start).toHaveValue('19:00');
    press('수정 취소');
    await waitFor(() => expect(screen.getByRole('button', { name: /한 번 자동 신청/ })).toBeEnabled());
    const restore = new Event('pageshow');
    Object.defineProperty(restore, 'persisted', { value: true });
    fireEvent(window, restore);
    await waitFor(() => expect(screen.getByRole('button', { name: '자동 신청 설정' })).toBeEnabled());
    expect(screen.queryByRole('button', { name: /한 번 자동 신청/ })).toBeNull();
    expect(api.post).not.toHaveBeenCalled();
});

it('asks for explicit opt in, sends one exact approval, and recovers the stop control after leaving chat', async () => {
    const view = mount();
    const confirm = await openApproval();
    await waitFor(() => expect(confirm).toBeEnabled());
    expect(api.post).not.toHaveBeenCalled();
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    expect(await screen.findByRole('button', { name: '자동 신청 중지' })).toBeVisible();
    expect(api.post).toHaveBeenCalledTimes(1);
    expect(api.post).toHaveBeenCalledWith(path, expect.objectContaining({
        ...task.watch, publicId: current, memberId: 4, storeId: 21, applyOnceWithoutDeposit: true, expiresAt: task.expiresAt,
    }), { _sessionEpoch: revision });
    view.unmount();
    mount(false);
    fireEvent.click(await screen.findByRole('button', { name: '자동 신청 중지' }));
    expect(await screen.findByText('자동 신청을 중지했어요.')).toBeVisible();
    expect(api.delete).toHaveBeenCalledWith(path + '/' + status.id, { _sessionEpoch: revision });
    expect(api.post).toHaveBeenCalledTimes(1);
});

it('requires the current notice and refuses a different signed in member', async () => {
    consent = { enabled: true, version: 'test', hash: 'a'.repeat(64), details: {} };
    mount();
    const confirm = await openApproval();
    const boxes = await screen.findAllByRole('checkbox');
    expect(confirm).toBeDisabled();
    fireEvent.click(boxes[0]);
    expect(confirm).toBeDisabled();
    fireEvent.click(boxes[1]);
    await waitFor(() => expect(confirm).toBeEnabled());
    auth.user = { id: 44, role: 'ADMIN' };
    fireEvent.click(confirm);
    expect(api.post).not.toHaveBeenCalled();
});

it('never associates a previous success with a new approval whose response was lost', async () => {
    status = { id: crypto.randomUUID(), ...task.watch, name: '이전 가게', expiresAt: task.expiresAt, state: 'CONFIRMED', time: '19:30' };
    api.post.mockRejectedValueOnce(new Error('Unknown result'));
    mount();
    const confirm = await openApproval();
    await waitFor(() => expect(confirm).toBeEnabled());
    fireEvent.click(confirm);
    expect(await screen.findByText(/이번 자동 신청 결과를 확인할 수 없어요/)).toBeVisible();
    fireEvent.click(await screen.findByRole('button', { name: '자동 신청 상태 다시 확인' }));
    expect(await screen.findByText(/이번 자동 신청 결과를 확인할 수 없어요/)).toBeVisible();
    expect(api.post).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/한 번 자동 신청/)).not.toBeInTheDocument();
});

it('preserves pending status without claiming confirmation', async () => {
    status = { id: crypto.randomUUID(), ...task.watch, name: store.name, expiresAt: task.expiresAt, state: 'PENDING', time: '19:30' };
    mount(false);
    expect(await screen.findByText(/승인을 기다리고 있어요/)).toBeVisible();
    expect(screen.queryByText(/예약이 확정/)).not.toBeInTheDocument();
    expect(api.post).not.toHaveBeenCalled();
});
