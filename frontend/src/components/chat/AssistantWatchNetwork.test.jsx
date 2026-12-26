import { StrictMode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { HttpResponse, http } from 'msw';
import { setupServer } from 'msw/node';
import { MemoryRouter } from 'react-router-dom';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import api from '../../api/axios';
import { canonicalApiPath } from '../../api/apiVersion';
import { currentSession } from '../../api/sessionScope';
import { planAssistantTask } from '../../utils/assistantTasks';
import AssistantTask from './AssistantTask';
import { WatchStatus } from './AssistantWatch';

const auth = vi.hoisted(() => ({}));
vi.mock('../../store/useAuthStore', () => ({ default: Object.assign(select => select(auth), { getState: () => auth }) }));

const current = 'ea42f6f9-6a3c-4f39-8254-8b34f2601605';
const store = { publicId: current, name: '가상 가게', id: 21, reservationEnabled: true, noShowDeposit: 0 };
const sample = '내일 오후 7시부터 8시 사이에 이 가게 두 자리 나면 자동 예약해줘. 예약금 없는 경우만.';
const endpoint = '/api/ai/reservation-watch';
const mock = setupServer();
const originalURL = api.defaults.baseURL;
const revision = currentSession().epoch;
const ok = data => HttpResponse.json({ success: true, data });
const calls = [];
let client, task, status, start, cancel;

beforeAll(() => {
    api.defaults.baseURL = window.location.origin;
    mock.listen({ onUnhandledRequest: 'error' });
});
afterAll(() => {
    mock.close();
    api.defaults.baseURL = originalURL;
});
beforeEach(() => {
    Object.assign(auth, { user: { id: 4, role: 'ADMIN' }, isLoggedIn: true, sessionRevision: revision });
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    task = planAssistantTask(sample, { current, turns: [] }).task;
    status = { state: 'IDLE' };
    calls.length = 0;
    start = body => {
        status = { ...body, state: 'WAITING', from: '19:00:00', until: '20:00:00' };
        return ok(status);
    };
    cancel = () => {
        status = { ...status, state: 'CANCELLED' };
        return ok(status);
    };
    mock.use(http.all('*', async ({ request }) => {
        const path = canonicalApiPath(new URL(request.url).pathname);
        const method = request.method;
        calls.push(method + ' ' + path);
        if (path === endpoint && method === 'GET') {
            if (request.headers.get('API-Version') !== '1.0') return new HttpResponse(null, { status: 400 });
            return ok(status);
        }
        if (path === endpoint && method === 'POST') return start(await request.json());
        if (path === endpoint + '/' + status.id && method === 'DELETE') return cancel();
        if (method === 'GET' && path === '/api/stores/' + current) return ok(store);
        if (method === 'GET' && path === '/api/reservations/availability') return ok([]);
        if (method === 'GET' && path === '/api/reservations/notices/21') return ok({ enabled: false });
        return new HttpResponse(null, { status: 404 });
    }));
});
afterEach(() => {
    cleanup();
    client.clear();
    mock.resetHandlers();
});

function open() {
    return render(<StrictMode><MemoryRouter><QueryClientProvider client={client}>
        <AssistantTask task={task} memberId={4} revision={revision} localAutomation onNavigate={vi.fn()} review={vi.fn()} />
        <WatchStatus memberId={4} revision={revision} onNavigate={vi.fn()} />
    </QueryClientProvider></MemoryRouter></StrictMode>);
}
const writes = () => calls.filter(call => !call.startsWith('GET '));
async function approve() {
    const setup = await screen.findByRole('button', { name: '자동 신청 설정' });
    await waitFor(() => expect(setup).toBeEnabled());
    fireEvent.click(setup);
    const submit = await screen.findByRole('button', { name: /한 번 자동 신청/ });
    await waitFor(() => expect(submit).toBeEnabled());
    expect(writes()).toEqual([]);
    fireEvent.click(submit);
    fireEvent.click(submit);
}

it('신청은 서버에 도착했지만 응답이 끊기면 조회로 복구하고 중지를 한 번만 보내요', async () => {
    start = body => {
        status = { ...body, state: 'WAITING' };
        return HttpResponse.error();
    };
    open();
    await approve();
    const stop = await screen.findByRole('button', { name: '자동 신청 중지' });
    await waitFor(() => expect(stop).toBeEnabled());
    expect(status).toMatchObject({ memberId: 4, storeId: 21, guests: 2, applyOnceWithoutDeposit: true });
    fireEvent.click(stop);
    fireEvent.click(stop);
    expect(await screen.findByText('자동 신청을 중지했어요.')).toBeVisible();
    expect(writes()).toEqual(['POST ' + endpoint, 'DELETE ' + endpoint + '/' + status.id]);
});

it('서버가 신청을 먼저 시작한 경우 중지 완료로 보이지 않고 다시 열면 승인 대기를 복원해요', async () => {
    cancel = () => {
        status = { ...status, state: 'SUBMITTING', time: '19:30:00' };
        return ok(status);
    };
    const view = open();
    await approve();
    const stop = await screen.findByRole('button', { name: '자동 신청 중지' });
    await waitFor(() => expect(stop).toBeEnabled());
    fireEvent.click(stop);
    expect(await screen.findByText(/예약을 신청하고 있어요/)).toBeVisible();
    expect(screen.queryByText(/중지했어요/)).toBeNull();
    expect(screen.queryByRole('button', { name: '자동 신청 중지' })).toBeNull();
    view.unmount();
    status = { ...status, state: 'PENDING' };
    open();
    expect(await screen.findByText(/가게의 승인을 기다리고 있어요/)).toBeVisible();
    expect(screen.queryByText(/예약이 확정됐어요/)).toBeNull();
    expect(writes()).toHaveLength(2);
});

it('신청 응답 도중 계정이 바뀌면 이전 계정의 결과를 새 세션에 반영하지 않아요', async () => {
    let resume;
    start = body => new Promise(resolve => {
        resume = () => resolve(ok({ ...body, state: 'CONFIRMED', time: '19:30:00' }));
    });
    open();
    await approve();
    await waitFor(() => expect(resume).toBeTypeOf('function'));
    auth.user = { id: 5, role: 'ADMIN' };
    await act(async () => resume());
    await waitFor(() => expect(client.isMutating()).toBe(0));
    expect(screen.queryByText(/예약이 확정됐어요/)).toBeNull();
    expect(client.getQueryData(['assistant', 4, revision, 'automatic-reservation'])?.state).not.toBe('CONFIRMED');
    expect(writes()).toEqual(['POST ' + endpoint]);
});
