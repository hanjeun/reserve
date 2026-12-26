import { createRef } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { advanceSession } from '../../api/sessionScope';
import api from '../../api/axios';
import AssistantReservationConversation from './AssistantReservationDialog';
import AssistantBookingConfirmation from './AssistantBookingConfirmation';

const calls = vi.hoisted(() => ({
    message: { info: vi.fn(), warning: vi.fn(), error: vi.fn() }, done: vi.fn(), busy: vi.fn(), submit: vi.fn(),
    store: { id: 20, name: '모의 공방', noShowDeposit: 0 }, actions: vi.fn(),
}));
vi.mock('../../api/axios', () => ({ default: { get: vi.fn(), post: vi.fn(), patch: vi.fn() } }));
vi.mock('../../store/useAuthStore', () => ({ default: pick => pick({ sessionRevision: 3, user: { id: 7 }, isLoggedIn: true }) }));
vi.mock('../../hooks/useLiveUpdatesStatus', () => ({ default: () => ({ present: true }) }));
vi.mock('../../hooks/useMessage', () => ({ default: () => ({ message: calls.message }) }));
vi.mock('../../hooks', async () => ({
    useMessage: () => ({ message: calls.message }), useReservations: (await import('../../hooks/useReservations')).default,
}));
vi.mock('../../hooks/useStoreData', () => ({ default: () => ({ store: calls.store }) }));
vi.mock('../../hooks/useStoreDetailActions', () => ({ default: calls.actions }));
vi.mock('../reservation/StoreReservationPanel', () => ({ ReservationPanel: () => null }));
vi.mock('../reservation/AdmissionModal', () => ({ default: () => null }));
vi.mock('../reservation/ReservationChallengeModal', () => ({ default: () => null }));
vi.mock('../reservation/ReservationConsentField', () => ({
    default: ({ onReadyChange }) => <button onClick={() => onReadyChange(true)}>안내 확인</button>,
}));

const booking = { id: 21, memberId: 7, storeId: 20, storeName: '모의 공방', status: 'CONFIRMED',
    reservationDate: '2035-01-01', reservationTime: '10:00', guestCount: 2, depositPaid: true, depositAmount: 5000 };
const draft = { storePublicId: 'f85e019c-cc30-4dcd-a789-ea6e86d9aec5', date: '2035-01-01', time: '11:00', guests: 2 };
function show(creating = false, fields = {}) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    const ref = createRef();
    const props = { ref, completed: calls.done, onBusy: calls.busy };
    const expiresAt = Date.now() + 60000;
    const view = render(<QueryClientProvider client={client}>{creating
        ? <AssistantBookingConfirmation {...props} draft={{ ...draft, expiresAt, ...fields }} />
        : <AssistantReservationConversation {...props} proposal={{ kind: 'CANCEL', expiresAt, ...fields }} />}
    </QueryClientProvider>);
    return { ...view, client, reply: async question => {
        await act(async () => { expect(ref.current.reply(question)).toBe(true); });
    } };
}

let detail;
let refund;
let slots;
beforeEach(() => {
    vi.clearAllMocks();
    detail = { ...booking };
    refund = { refundAmount: 2000, refundRate: 40, reason: '기본 조건' };
    slots = [{ time: draft.time, available: true, remainingCapacity: 2 }];
    calls.actions.mockReturnValue({ onFinish: calls.submit, reservationSubmitting: false });
    calls.store.noShowDeposit = 0;
    api.get.mockImplementation(async path => {
        if (path === '/api/reservations/my/page') return { content: [{ ...booking, id: 99 }, booking], page: { totalPages: 1 } };
        if (path === '/api/reservations/21') return detail;
        if (path === '/api/payment/refund-preview/21') return refund;
        if (path === '/api/reservations/availability') return slots;
        throw new Error('Unexpected read ' + path);
    });
    api.patch.mockResolvedValue({ paymentOutcome: 'REFUND_PENDING' });
});

async function selected() {
    const view = show();
    await screen.findByText('2번 · 모의 공방');
    await view.reply('두 번째');
    await screen.findByText(/2,000원 환불 예상/);
    return view;
}

it('selects an ordinal locally, requires the named action, and rechecks the quote before one cancellation', async () => {
    const { reply } = await selected();
    for (const text of ['네', '좋아요', '취소해줘?', '환불되면 취소해 줘']) await reply(text);
    expect(api.patch).not.toHaveBeenCalled();
    refund = { ...refund, refundAmount: 1000 };
    await reply('취소해줘');
    await screen.findByText(/1,000원 환불 예상/);
    expect(api.patch).not.toHaveBeenCalled();
    await reply('네, 취소해 주세요');
    expect(api.patch).toHaveBeenCalledExactlyOnceWith('/api/reservations/21/cancel');
    expect(calls.done).toHaveBeenCalledWith('예약이 취소됐어요. 환불을 진행 중이에요.');
    expect(api.post).not.toHaveBeenCalled();
});

it('shows an invalid booking target inline before looking up availability', async () => {
    calls.actions.mockReturnValue({ onFinish: calls.submit, assistantTargetError: '예약 대상을 확인할 수 없어요.' });
    const { reply } = show(true);
    expect(screen.getByRole('status')).toHaveTextContent('예약 대상을 확인할 수 없어요.');
    await reply('예약 신청해 주세요');
    expect(api.get).not.toHaveBeenCalled();
    expect(calls.submit).not.toHaveBeenCalled();
});

it('treats a negative command as stopping the action', async () => {
    const { reply } = await selected();
    await reply('예약 취소하지 마');
    expect(calls.done).toHaveBeenCalledWith('예약 취소를 중단했어요.');
    expect(api.patch).not.toHaveBeenCalled();
});

it.each(['cancelled', 'wrong account', 'not cancelled'])('verifies an empty cancellation result against the same record %s', async mode => {
    const { reply } = await selected();
    api.patch.mockImplementationOnce(async () => {
        if (mode !== 'not cancelled') detail = { ...booking, status: 'CANCELLED', memberId: mode === 'wrong account' ? 8 : 7 };
        return null;
    });
    await reply('예약을 취소해 주세요');
    expect(api.patch).toHaveBeenCalledOnce();
    if (mode === 'cancelled') expect(calls.done).toHaveBeenCalledWith('예약이 취소됐어요.');
    else {
        expect(calls.done).not.toHaveBeenCalled();
        expect(calls.message.warning).toHaveBeenCalledWith(expect.stringContaining('결과를 확인하지 못했어요'));
    }
});

it.each([{ memberId: 8 }, { storeId: 23 }, { reservationId: 22 }])('rejects an inconsistent cancellation result %o', async mismatch => {
    const view = await selected();
    api.patch.mockResolvedValueOnce({ paymentOutcome: 'REFUNDED', ...mismatch });
    await view.reply('취소해줘');
    expect(calls.done).not.toHaveBeenCalled();
    expect(calls.message.warning).toHaveBeenCalledWith(expect.stringContaining('결과를 확인하지 못했어요'));
});

it.each(['unmounted', 'new account', 'changed conditions', 'invalid quote', 'excess refund'])('stops cancellation before a write on %s', async mode => {
    const view = await selected();
    if (mode === 'unmounted' || mode === 'new account') {
        let finish;
        api.get.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
        await view.reply('취소해줘');
        if (mode === 'unmounted') view.unmount();
        else advanceSession();
        await act(async () => finish(booking));
    } else {
        if (mode === 'changed conditions') detail = { ...booking, guestCount: 3 };
        else if (mode === 'excess refund') refund = { ...refund, refundAmount: booking.depositAmount + 1 };
        else refund = null;
        await view.reply('취소해줘');
    }
    expect(api.patch).not.toHaveBeenCalled();
    expect(calls.done).not.toHaveBeenCalled();
});

it('checks capacity with the actual availability endpoint after consent and before creation', async () => {
    const { reply } = show(true, { zeroDepositOnly: true });
    fireEvent.click(await screen.findByRole('button', { name: '안내 확인' }));
    await reply('네');
    expect(calls.submit).not.toHaveBeenCalled();
    slots = [{ ...slots[0], remainingCapacity: 1 }];
    await reply('예약 신청해 주세요');
    await screen.findByText(/예약 조건이 바뀌었어요/);
    expect(api.get).toHaveBeenCalledTimes(2);
    expect(api.get).toHaveBeenLastCalledWith('/api/reservations/availability',
        { params: { storeId: 20, date: draft.date }, signal: expect.any(AbortSignal) });
    expect(calls.submit).not.toHaveBeenCalled();
});

it('submits one explicit free booking only after the consent control is ready', async () => {
    const { reply } = show(true, { zeroDepositOnly: true });
    const consent = await screen.findByRole('button', { name: '안내 확인' });
    await reply('신청해줘');
    expect(calls.submit).not.toHaveBeenCalled();
    fireEvent.click(consent);
    await reply('네, 예약 신청해 주세요.');
    await waitFor(() => expect(calls.submit).toHaveBeenCalledOnce());
    expect(calls.actions).toHaveBeenCalledWith(expect.objectContaining({ assistantAction: expect.objectContaining({
        reservationId: null, zeroDepositOnly: true,
    }) }));
});

it('stops a paid offer before fetching slots when the request requires a zero deposit', async () => {
    calls.store.noShowDeposit = 1000;
    const { reply } = show(true, { zeroDepositOnly: true });
    expect(screen.getByRole('status')).toHaveTextContent('예약금이 없는 조건');
    await reply('신청해줘');
    expect(api.get).not.toHaveBeenCalled();
    expect(calls.submit).not.toHaveBeenCalled();
});
