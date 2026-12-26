import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import dayjs from 'dayjs';
import api from '../../api/axios';
import { advanceSession } from '../../api/sessionScope';
import useStoreDetailActions from '../useStoreDetailActions';

const calls = vi.hoisted(() => ({
    prepare: vi.fn(), recoverEntry: vi.fn(), complete: vi.fn(), attempt: vi.fn(), clear: vi.fn(),
    saved: vi.fn(), pay: vi.fn(), fields: vi.fn(), message: { info: vi.fn(), warning: vi.fn(), error: vi.fn(), success: vi.fn() },
}));
vi.mock('../../services/serviceAdmissionService', () => ({ prepareCoreWork: calls.prepare }));
vi.mock('../useReservationAdmission', () => ({ default: () => ({
    restoreEntry: calls.recoverEntry, enter: async () => null, getPendingAttempt: async () => null, complete: calls.complete,
}) }));
vi.mock('../../utils/reservationRequest', () => ({
    reservationRequestAttempt: calls.attempt, completeReservationRequest: calls.clear,
}));
vi.mock('../../store/useAuthStore', () => ({ default: pick => pick({ sessionRevision: 3 }) }));

const values = () => ({ reservationDate: dayjs().add(3, 'day'), reservationTime: '11:30', guestCount: 3 });
const reservation = (overrides = {}) => ({
    id: 50, memberId: 7, storeId: 10, status: 'CONFIRMED', guestCount: 2,
    reservationDate: values().reservationDate.format('YYYY-MM-DD'), reservationTime: '10:00:00',
    depositPaid: false, depositAmount: 0, ...overrides,
});
function renderActions(action = {}, store = {}) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    const wrapper = ({ children }) => <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={['/stores?edit=999']}>{children}</MemoryRouter>
    </QueryClientProvider>;
    const props = {
        id: 10, store: { id: 10, noShowDeposit: 0, ...store }, isLoggedIn: true, user: { id: 7, role: 'ADMIN' },
        form: { setFields: vi.fn(), setFieldsValue: calls.fields }, message: calls.message, pay: calls.pay,
        onReservationSuccess: calls.saved, assistantAction: { reservationId: null, expiresAt: Date.now() + 60000, ...action },
    };
    return renderHook(() => useStoreDetailActions(props), { wrapper });
}

beforeEach(() => {
    vi.clearAllMocks();
    calls.prepare.mockResolvedValue(true);
    calls.attempt.mockResolvedValue({ requestId: 'fixture-request', reused: false });
    vi.spyOn(api, 'get').mockResolvedValue(reservation());
    vi.spyOn(api, 'post').mockResolvedValue(reservation({ reservationTime: '11:30:00', guestCount: 3 }));
    vi.spyOn(api, 'patch').mockResolvedValue(reservation({ reservationTime: '11:30:00', guestCount: 3 }));
});
afterEach(() => vi.restoreAllMocks());

it('uses the chosen reservation instead of the underlying URL and rechecks it before applying changes', async () => {
    const { result } = renderActions({ reservationId: 50, time: '11:30', guests: 3 });
    await waitFor(() => expect(result.current.editingReservation?.id).toBe(50));
    expect(calls.fields).toHaveBeenCalledWith(expect.objectContaining({ guestCount: 3, reservationTime: '11:30' }));
    await act(() => result.current.onFinish(values()));
    expect(api.get.mock.calls.map(([url]) => url)).toEqual(['/api/reservations/50', '/api/reservations/50']);
    expect(api.patch).toHaveBeenCalledExactlyOnceWith('/api/reservations/50', expect.objectContaining({ guestCount: 3 }));
    expect(api.post).not.toHaveBeenCalled();
    expect(calls.saved).toHaveBeenCalledWith('예약을 변경했어요.');
});

it.each([{ id: 51 }, { memberId: 9 }, { depositPaid: true }, { status: 'CANCELLED' }, { guestCount: 4 }])(
    'blocks a stale edit after a change in %o', async difference => {
        api.get.mockResolvedValueOnce(reservation()).mockResolvedValueOnce(reservation(difference));
        const { result } = renderActions({ reservationId: 50 });
        await waitFor(() => expect(result.current.editingReservation).toBeTruthy());
        await act(() => result.current.onFinish(values()));
        expect(result.current.editLoadError).toBeTruthy();
        expect(api.patch).not.toHaveBeenCalled();
        expect(api.post).not.toHaveBeenCalled();
        expect(calls.saved).not.toHaveBeenCalled();
    });

it('does not report success on empty update data', async () => {
    api.patch.mockResolvedValueOnce(null);
    const { result } = renderActions({ reservationId: 50 });
    await waitFor(() => expect(result.current.editingReservation).toBeTruthy());
    await act(() => result.current.onFinish(values()));
    expect(calls.saved).not.toHaveBeenCalled();
    expect(calls.message.warning).toHaveBeenCalledWith(expect.stringContaining('변경 결과를 확인하지 못했어요'));
});

it('requires a valid edit target and never falls through to creation', async () => {
    const { result } = renderActions({ reservationId: 0 });
    await act(() => result.current.onFinish(values()));
    expect(result.current.assistantTargetError).toMatch(/예약 대상을 확인할 수 없어요/);
    expect(calls.message.warning).not.toHaveBeenCalled();
    expect(api.get).not.toHaveBeenCalled();
    expect(api.patch).not.toHaveBeenCalled();
    expect(api.post).not.toHaveBeenCalled();
});

it('keeps unpaid booking and idempotency state without opening payment', async () => {
    api.post.mockResolvedValueOnce(reservation({ status: 'PENDING', depositAmount: 5000, guestCount: 3, reservationTime: '11:30' }));
    const { result } = renderActions({}, { noShowDeposit: 5000 });
    await act(() => result.current.onFinish(values()));
    expect(api.post).toHaveBeenCalledOnce();
    expect(api.post.mock.calls[0][1]).not.toHaveProperty('zeroDepositOnly');
    expect(api.get).not.toHaveBeenCalled();
    expect(calls.saved).toHaveBeenCalledWith('예약을 신청했어요. 내 예약에서 예약금을 결제해주세요.');
    expect(calls.clear).not.toHaveBeenCalled();
    expect(calls.pay).not.toHaveBeenCalled();
});

it('keeps a recovered, expired payment as a read and never starts payment or another booking', async () => {
    calls.attempt.mockResolvedValueOnce({ requestId: 'prior', reused: true });
    api.post.mockResolvedValueOnce({ outcome: 'RESERVED', reservation: reservation({ status: 'PENDING', depositAmount: 5000,
        paymentDeadline: '2020-01-01T00:00:00Z', guestCount: 3, reservationTime: '11:30' }) });
    const { result } = renderActions({}, { noShowDeposit: 5000 });
    await act(() => result.current.onFinish(values()));
    expect(api.post).toHaveBeenCalledExactlyOnceWith('/api/reservations/requests/result', expect.objectContaining({ requestId: 'prior' }),
        expect.objectContaining({ signal: expect.any(AbortSignal) }));
    expect(calls.saved).toHaveBeenCalledWith(expect.stringContaining('결제 기한을 다시 확인'));
    expect(calls.pay).not.toHaveBeenCalled();
});

it.each([{ status: 'UNKNOWN' }, { memberId: 12 }, { id: 0 }, { depositAmount: 1000 }])(
    'never claims a free booking when the result contradicts the request %o', async difference => {
        api.post.mockResolvedValueOnce(reservation({ guestCount: 3, reservationTime: '11:30', ...difference }));
        const { result } = renderActions({ zeroDepositOnly: true });
        await act(() => result.current.onFinish(values()));
        expect(api.post).toHaveBeenCalledExactlyOnceWith('/api/reservations', expect.objectContaining({ zeroDepositOnly: true }), undefined);
        expect(calls.saved).not.toHaveBeenCalled();
        expect(calls.pay).not.toHaveBeenCalled();
        expect(calls.clear).not.toHaveBeenCalled();
    });

it.each([undefined, null, 5000])('does not submit a free-only draft with a %s deposit', async noShowDeposit => {
    const { result } = renderActions({ zeroDepositOnly: true }, { noShowDeposit });
    await act(() => result.current.onFinish(values()));
    expect(api.post).not.toHaveBeenCalled();
    expect(calls.saved).not.toHaveBeenCalled();
});

it('keeps a request recoverable when the panel closes before the creation response', async () => {
    let finish;
    api.post.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const view = renderActions();
    let operation;
    await act(async () => { operation = view.result.current.onFinish(values()); });
    await waitFor(() => expect(api.post).toHaveBeenCalledOnce());
    view.unmount();
    await act(async () => {
        finish(reservation({ guestCount: 3, reservationTime: '11:30' }));
        await operation;
    });
    expect(calls.saved).not.toHaveBeenCalled();
    expect(calls.clear).not.toHaveBeenCalled();
    expect(calls.pay).not.toHaveBeenCalled();
});

it.each(['expiry', 'account', 'unmount'])('stops before sending if %s changes while awaiting admission', async mode => {
    let proceed;
    calls.prepare.mockReturnValueOnce(new Promise(resolve => { proceed = resolve; }));
    const now = Date.now();
    const view = renderActions({ expiresAt: now + 30000 });
    let pending;
    await act(async () => { pending = view.result.current.onFinish(values()); });
    await waitFor(() => expect(calls.prepare).toHaveBeenCalledOnce());
    if (mode === 'expiry') vi.spyOn(Date, 'now').mockReturnValue(now + 30001);
    if (mode === 'account') advanceSession();
    if (mode === 'unmount') view.unmount();
    await act(async () => { proceed(true); await pending; });
    expect(api.post).not.toHaveBeenCalled();
    expect(calls.saved).not.toHaveBeenCalled();
});
