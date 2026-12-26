import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import api from '../../api/axios';
import { planAssistantTask } from '../../utils/assistantTasks';
import AssistantMemberTask from './AssistantMemberTask';

const calls = vi.hoisted(() => ({
    revision: 3, role: 'ADMIN', message: { success: vi.fn(), warning: vi.fn(), error: vi.fn() },
    confirm: vi.fn(), destroy: vi.fn(), navigate: vi.fn(), store: vi.fn(), download: vi.fn(),
}));
vi.mock('../../api/axios', () => ({ default: { get: vi.fn(), delete: vi.fn(), post: vi.fn(), patch: vi.fn() } }));
vi.mock('../../store/useAuthStore', () => {
    const read = () => ({ sessionRevision: calls.revision, user: { id: 7, role: calls.role }, isLoggedIn: true });
    return { default: Object.assign(pick => pick(read()), { getState: read }) };
});
vi.mock('../../hooks/useMessage', () => ({ default: () => calls }));
vi.mock('../../utils/downloadBlob', () => ({ default: calls.download }));
vi.mock('../../hooks/useStoreData', () => ({ default: calls.store }));
vi.mock('../common', () => ({
    Button: ({ children, onClick, disabled }) => <button onClick={onClick} disabled={disabled}>{children}</button>,
    FormField: ({ children }) => <div>{children}</div>,
    FormInput: () => null,
    FormModal: ({ open, children, onSubmit, submitting, submitDisabled }) => open && <div role="dialog">
        {children}<button onClick={onSubmit} disabled={submitting || submitDisabled}>접수하기</button>
    </div>,
}));

const publicId = 'f85e019c-cc30-4dcd-a789-ea6e86d9aec5';
const booking = { id: 21, memberId: 7, storeId: 20, storeName: '모의 공방', storePublicId: publicId,
    reservationDate: '2035-01-01', reservationTime: '10:00', guestCount: 2, status: 'COMPLETED' };
const waiting = { storeName: '대기 공방', storePublicId: publicId, entry: { id: 4, storeId: 20, status: 'WAITING',
    businessDate: '2035-01-01', entryNumber: 11, partySize: 2 } };
const policy = { intakeReady: true, noticePublishedAt: '2034-01-01T12:00:00Z', finishedRecordRetentionDays: 7 };
const paid = { type: 'reservation', status: 'PAID', amount: 5000, merchantUid: 'test-uid', reservation: { id: 21 } };
const active = { ...booking, status: 'CONFIRMED', depositPaid: true, depositAmount: 5000 };
const page = rows => ({ content: rows, page: { totalPages: 1 } });
let saved, detail, waitingDetail, getStatus;
beforeEach(() => {
    vi.clearAllMocks();
    calls.revision = 3;
    calls.role = 'ADMIN';
    calls.confirm.mockReturnValue({ destroy: calls.destroy });
    calls.store.mockReturnValue({ store: { id: 20, name: '모의 공방', publicId, waitingIntakeMode: 'REMOTE' } });
    detail = booking;
    saved = page([booking, { ...active, id: 99 }, { ...booking, id: 30, memberId: 8, storeName: '다른 계정' }]);
    waitingDetail = waiting;
    getStatus = paid;
    api.get.mockImplementation(async path => {
        if (path === '/api/reservations/my/page') return saved;
        if (path === '/api/reservations/21') return detail;
        if (path === '/api/waiting/retention-policy') return policy;
        if (path === '/api/waiting/my') return page([waiting, { ...waiting, entry: { ...waiting.entry, id: 5, status: 'SEATED' } }]);
        if (path === '/api/waiting/my/4') return waitingDetail;
        if (path === '/api/payment/status/reservations/21') return getStatus;
        if (path === '/api/payment/refund-preview/21') return { refundAmount: 2400, refundRate: 48 };
        throw new Error('Unexpected read ' + path);
    });
    api.post.mockResolvedValue({ ...waiting.entry, status: 'CANCELLED' });
    api.delete.mockResolvedValue(null);
});

function Location() {
    const location = useLocation();
    return <output>{location.pathname}{JSON.stringify(location.state)}</output>;
}
function show(command, path = '/store/' + publicId, now = Date.now()) {
    const { task } = planAssistantTask(command, { turns: [], current: publicId }, now);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    const invalidated = vi.spyOn(client, 'invalidateQueries');
    const view = render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[path]}>
        <AssistantMemberTask kind={task.kind} task={task} memberId={7} revision={3}
            storePublicId={task.storePublicId} onNavigate={calls.navigate} />
        <Location />
    </MemoryRouter></QueryClientProvider>);
    return { ...view, invalidated, task };
}

async function choose(label) {
    const button = await screen.findByRole('button', { name: label });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(calls.confirm).toHaveBeenCalledOnce();
    expect(api.post).not.toHaveBeenCalled();
    expect(api.delete).not.toHaveBeenCalled();
    return calls.confirm.mock.calls[0][0];
}

it('only joins the open store after the existing retention notice and privacy consent', async () => {
    show('이 가게 웨이팅 신청해줘');
    fireEvent.click(screen.getByRole('button', { name: '웨이팅 접수' }));
    const agree = screen.getByRole('checkbox', { name: '가게에 개인정보 제공 동의' });
    const submit = screen.getByRole('button', { name: '접수하기' });
    await waitFor(() => expect(agree).not.toBeDisabled());
    expect(submit).toBeDisabled();
    expect(api.post).not.toHaveBeenCalled();
    fireEvent.click(agree);
    fireEvent.click(submit);
    fireEvent.click(submit);
    await waitFor(() => expect(api.post).toHaveBeenCalledOnce());
    expect(api.post).toHaveBeenCalledWith('/api/waiting/stores/20/entries', expect.objectContaining({
        partySize: 1, clientRequestId: expect.any(String), privacyAgreed: true,
        privacyNoticePublishedAt: policy.noticePublishedAt,
    }), expect.anything());
});

it('keeps a different store QR out of the requested join', () => {
    show('웨이팅 등록', '/store/18386134-1234-4300-9999-0ceabc000001#waiting-token=mock');
    expect(screen.getByRole('link', { name: '가게에서 웨이팅 확인하기' })).toHaveAttribute('href', '/store/' + publicId);
    expect(screen.queryByRole('button', { name: '웨이팅 접수' })).toBeNull();
    expect(api.get).not.toHaveBeenCalled();
});

it('checks the active waiting again after confirmation and submits once', async () => {
    const { invalidated } = show('웨이팅 취소해줘');
    const modal = await choose('웨이팅 취소');
    await act(async () => Promise.all([modal.onOk(), modal.onOk()]));
    expect(api.get).toHaveBeenCalledWith('/api/waiting/my/4', expect.anything());
    expect(api.post).toHaveBeenCalledOnce();
    expect(api.post).toHaveBeenCalledWith('/api/waiting/entries/4/cancel', undefined, expect.anything());
    expect(calls.message.success).toHaveBeenCalledOnce();
    expect(invalidated).toHaveBeenCalledWith({ queryKey: ['waiting', 3] });
});

it('never cancels a waiting that was seated after the user opened confirmation', async () => {
    show('웨이팅 취소');
    const modal = await choose('웨이팅 취소');
    waitingDetail = { ...waiting, entry: { ...waiting.entry, status: 'SEATED' } };
    await act(modal.onOk);
    expect(api.post).not.toHaveBeenCalled();
    expect(calls.message.warning).toHaveBeenCalledOnce();
});

it('does not trust a cancellation response for a different entry', async () => {
    show('웨이팅 취소');
    const modal = await choose('웨이팅 취소');
    api.post.mockResolvedValueOnce({ ...waiting.entry, id: 99, status: 'CANCELLED' });
    await act(modal.onOk);
    expect(calls.message.success).not.toHaveBeenCalled();
    expect(calls.message.warning).toHaveBeenCalledOnce();
});

it('only removes a finished reservation owned by the member and invalidates private caches', async () => {
    const { invalidated } = show('예약 내역 삭제');
    const modal = await choose('삭제');
    expect(screen.queryByText('다른 계정')).toBeNull();
    await act(async () => Promise.all([modal.onOk(), modal.onOk()]));
    expect(api.get).toHaveBeenCalledWith('/api/reservations/21', expect.anything());
    expect(api.delete).toHaveBeenCalledOnce();
    expect(api.delete).toHaveBeenCalledWith('/api/reservations/21/remove');
    expect(api.patch).not.toHaveBeenCalled();
    expect(invalidated).toHaveBeenCalledWith({ queryKey: ['reservations', 'my'] });
    expect(invalidated).toHaveBeenCalledWith({ queryKey: ['search-handoff', 7, 3, 'reservation', 21] });
    expect(calls.message.success).toHaveBeenCalledOnce();
});

it.each([{ memberId: 4 }, { status: 'PENDING' }, { status: 'UNCONFIRMED', personalUseEnded: false },
    { reservationTime: '12:00' }, { id: 22 }])('blocks a mismatched history recheck %o', async fields => {
    show('지난 예약 기록 삭제');
    const modal = await choose('삭제');
    detail = { ...booking, ...fields };
    await act(modal.onOk);
    expect(api.delete).not.toHaveBeenCalled();
    expect(calls.message.success).not.toHaveBeenCalled();
});

it.each(['cancel', 'unmount', 'expiry'])('guards history confirmation against %s', async event => {
    const { unmount, task } = show('예약 내역 삭제');
    const modal = await choose('삭제');
    if (event === 'cancel') modal.onCancel();
    if (event === 'unmount') {
        unmount();
        expect(calls.destroy).toHaveBeenCalledOnce();
    }
    const clock = event === 'expiry' && vi.spyOn(Date, 'now').mockReturnValue(task.expiresAt);
    try { await act(modal.onOk); } finally { if (clock) clock.mockRestore(); }
    expect(api.delete).not.toHaveBeenCalled();
    expect(calls.message.success).not.toHaveBeenCalled();
});

it.each(['revision', 'expiry'])('checks %s while the latest reservation is loading', async event => {
    const { task } = show('예약 내역 삭제');
    const modal = await choose('삭제');
    let resolve;
    detail = new Promise(done => { resolve = done; });
    let operation;
    await act(async () => { operation = modal.onOk(); });
    expect(api.get).toHaveBeenCalledWith('/api/reservations/21', expect.anything());
    if (event === 'revision') calls.revision++;
    const clock = event === 'expiry' && vi.spyOn(Date, 'now').mockReturnValue(task.expiresAt);
    try {
        await act(async () => { resolve(booking); await operation; });
    } finally {
        if (clock) clock.mockRestore();
    }
    expect(api.delete).not.toHaveBeenCalled();
    expect(calls.message.success).not.toHaveBeenCalled();
});

it('finds finished history on a later page and excludes pending accounts', async () => {
    saved = { content: [active], page: { totalPages: 2 } };
    show('예약 기록 삭제');
    const next = await screen.findByRole('button', { name: '다음' });
    expect(screen.queryByRole('button', { name: '삭제' })).toBeNull();
    saved = page([{ ...booking, status: 'UNCONFIRMED', personalUseEnded: true }]);
    fireEvent.click(next);
    await screen.findByRole('button', { name: '삭제' });
    expect(api.get).toHaveBeenLastCalledWith('/api/reservations/my/page',
        expect.objectContaining({ params: { page: 1, size: 10, sort: 'recent' } }));
});

it('does not retry or report an unconfirmed deletion as successful', async () => {
    show('예약 기록 삭제');
    const modal = await choose('삭제');
    api.delete.mockRejectedValueOnce({ isResponseUnconfirmed: true });
    await act(modal.onOk);
    expect(api.delete).toHaveBeenCalledOnce();
    expect(calls.message.warning).toHaveBeenCalledWith(expect.stringContaining('확인하지 못했어요'));
    expect(calls.message.success).not.toHaveBeenCalled();
});

it('reads only the requested payment and refund estimate and never prepares or verifies a charge', async () => {
    saved = page([active]);
    show('결제 상태');
    const open = await screen.findByRole('button', { name: '결제 정보 보기' });
    expect(api.get).toHaveBeenCalledOnce();
    fireEvent.click(open);
    expect(await screen.findByText(/환불 예상액 2,400원/)).toBeInTheDocument();
    const receipt = screen.getByRole('button', { name: '영수증 PDF 다운로드' });
    expect(screen.getByText('결제 상세 보기')).toHaveAttribute('href', '/payment/result?reservation_id=21');
    expect(api.get.mock.calls.map(([path]) => path)).toEqual([
        '/api/reservations/my/page', '/api/payment/status/reservations/21', '/api/payment/refund-preview/21',
    ]);
    const file = new Blob(['sample'], { type: 'application/pdf' });
    api.get.mockResolvedValueOnce(file);
    fireEvent.click(receipt);
    await waitFor(() => expect(calls.download).toHaveBeenCalledWith('RESERVE-결제확인서-test-uid.pdf', file));
    expect(api.get).toHaveBeenLastCalledWith('/api/payment/receipt/pdf',
        expect.objectContaining({ params: { merchantUid: 'test-uid' }, responseType: 'blob' }));
    expect(api.post).not.toHaveBeenCalled();
    expect(api.patch).not.toHaveBeenCalled();
});

it('never shows a receipt or estimates a refund on a mismatched payment', async () => {
    saved = page([active]);
    getStatus = { ...paid, reservation: { id: 30 } };
    show('영수증');
    fireEvent.click(await screen.findByRole('button', { name: '결제 정보 보기' }));
    await screen.findByText(/결제 정보를/);
    expect(api.get).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('button', { name: '영수증 PDF 다운로드' })).toBeNull();
    expect(api.post).not.toHaveBeenCalled();
});

it('keeps a pending refund distinct from a settled one', async () => {
    saved = page([active]);
    getStatus = { ...paid, status: 'REFUND_PENDING' };
    show('환불 예정액');
    fireEvent.click(await screen.findByRole('button', { name: '결제 정보 보기' }));
    await screen.findByText(/환불 확인 중/);
    expect(api.get).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(/환불 완료/)).toBeNull();
    expect(api.post).not.toHaveBeenCalled();
});

it('withholds a refund estimate when the account changes after reading the status', async () => {
    saved = page([active]);
    show('영수증');
    const open = await screen.findByRole('button', { name: '결제 정보 보기' });
    api.get.mockImplementationOnce(async () => { calls.revision++; return paid; });
    fireEvent.click(open);
    await screen.findByText(/결제 정보를/);
    expect(api.get).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('button', { name: '영수증 PDF 다운로드' })).toBeNull();
});

it.each([[null, '리뷰 작성', { openWrite: true, reviewReservationId: 21 }], [32, '리뷰 보기', { openReviewId: 32 }]])(
    'opens the original review path for review %s', async (reviewId, label, state) => {
        saved = page([{ ...booking, reviewId }, active, { ...booking, id: 78, reviewWritten: true }]);
        show(reviewId ? '리뷰 수정' : '리뷰 작성', '/my-reservations');
        fireEvent.click(await screen.findByRole('link', { name: label }));
        expect(calls.navigate).toHaveBeenCalledOnce();
        expect(screen.getByRole('status')).toHaveTextContent('/store/' + publicId + JSON.stringify(state));
        expect(api.post).not.toHaveBeenCalled();
    });

it('does not query private data with a stale task or role', () => {
    show('웨이팅 취소', '/', Date.now() - 601000);
    calls.role = 'MEMBER';
    show('예약 기록 삭제');
    expect(api.get).not.toHaveBeenCalled();
});
