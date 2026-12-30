import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import WaitingTab from './WaitingTab';
import waitingService from '../../services/waitingService';

const state = vi.hoisted(() => ({ revision: 1, stores: [{ id: 5, name: '가게 A' }], storesError: null, refetchStores: vi.fn(), success: vi.fn(), error: vi.fn(), confirm: vi.fn() }));
vi.mock('../../store/useAuthStore', () => {
    const useAuthStore = selector => selector({ sessionRevision: state.revision });
    useAuthStore.getState = () => ({ sessionRevision: state.revision });
    return { default: useAuthStore };
});
vi.mock('../../hooks', async () => ({
    useQueryParamsState: (await import('../../hooks/useQueryParamState')).useQueryParamsState,
    useMyStores: () => ({ stores: state.stores, loading: false, error: state.storesError, refetch: state.refetchStores }),
}));
vi.mock('../../hooks/useMessage', () => ({ default: () => ({ message: { success: state.success, error: state.error }, confirm: state.confirm }) }));
vi.mock('../../services/waitingService', () => ({ default: { getBoard: vi.fn(), create: vi.fn(), updateStatus: vi.fn(), updateIntake: vi.fn() } }));
vi.mock('../common', () => {
    const Card = ({ children }) => <div>{children}</div>;
    Card.Body = ({ children }) => <div>{children}</div>;
    return {
    Card,
    Button: ({ children, onClick, disabled, loading, ...props }) => <button onClick={onClick} disabled={disabled || loading} aria-busy={loading || undefined} aria-label={props['aria-label']}>{children}</button>,
    DataState: ({ title, error, compact, onRetry }) => <div data-compact={Boolean(compact)}>{title || error?.message}
        {onRetry && <button onClick={onRetry}>다시 불러오기</button>}</div>,
    FilterToolbar: ({ search }) => <input placeholder={search.placeholder} value={search.value} onChange={search.onChange} />,
    FormField: ({ children, error }) => <div>{children}{error && <span role="alert">{error}</span>}</div>,
    FormInput: ({ type = 'text', value, onChange, disabled, ...props }) => <input type={type} value={value ?? ''} disabled={disabled}
        aria-label={props['aria-label']} onChange={event => onChange(type === 'number' ? event.target.valueAsNumber : event)} />,
    FormModal: ({ open, children, onClose, onSubmit, submitting, submitDisabled, submitText }) => open && <div role="dialog">
        {children}<button disabled={submitting || submitDisabled} onClick={onSubmit}>{submitText}</button><button onClick={onClose}>닫기</button></div>,
    ReservationSummaryCardSkeleton: () => <div>불러오는 중</div>,
    };
});

const board = entries => ({ storeId: 5, businessDate: '2026-10-04', entries });
const entry = (id, status = 'WAITING') => ({ id, storeId: 5, businessDate: '2026-10-04', entryNumber: id,
    displayName: null, partySize: 1, status, createdAt: '2026-10-04T08:00:00Z' });
function setup() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    const content = <QueryClientProvider client={client}><MemoryRouter initialEntries={['/business?tab=waiting']}><WaitingTab /></MemoryRouter></QueryClientProvider>;
    const view = render(content);
    return { ...view, client, updateActor: () => view.rerender(
        <QueryClientProvider client={client}><MemoryRouter initialEntries={['/business?tab=waiting']}><WaitingTab /></MemoryRouter></QueryClientProvider>) };
}

beforeEach(() => {
    state.revision = 1;
    state.stores = [{ id: 5, name: '가게 A' }];
    state.storesError = null; state.refetchStores.mockReset().mockResolvedValue(null);
    state.success.mockReset(); state.error.mockReset(); state.confirm.mockReset();
    waitingService.getBoard.mockReset().mockResolvedValue(board([]));
    waitingService.create.mockReset(); waitingService.updateStatus.mockReset(); waitingService.updateIntake.mockReset();
});

it('opens read-only details from the managed board without changing call or cancellation actions', async () => {
    waitingService.getBoard.mockResolvedValue(board([{ ...entry(9), displayName: '대기 손님', partySize: 3 }]));
    const view = setup();
    const trigger = await screen.findByRole('button', { name: '9번 웨이팅 상세 보기' });
    expect(screen.getByRole('button', { name: '9번 호출' })).toBeInTheDocument();
    fireEvent.click(trigger);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('대기 손님')).toBeInTheDocument();
    expect(within(dialog).getByText('3명')).toBeInTheDocument();
    expect(dialog).toHaveTextContent('접수 시각');
    expect(dialog).toHaveTextContent('17:00');
    expect(waitingService.updateStatus).not.toHaveBeenCalled();
    state.revision = 2;
    waitingService.getBoard.mockResolvedValue(board([]));
    view.updateActor();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    view.unmount(); view.client.clear();
});
afterEach(() => vi.restoreAllMocks());

it('collapses failed store and board refreshes and retries both without losing the cached board', async () => {
    waitingService.getBoard.mockResolvedValue(board([entry(9)]));
    const view = setup();
    const row = await screen.findByRole('listitem', { name: '9번 대기 접수' });
    state.storesError = new Error('가게 목록 갱신 실패');
    view.updateActor();
    waitingService.getBoard.mockRejectedValueOnce(new Error('대기 명단 갱신 실패'));
    await act(async () => { await view.client.invalidateQueries({ queryKey: ['waiting', 1, 5] }); });
    await screen.findByText('대기 명단 갱신 실패');
    expect(screen.queryByText('가게 목록 갱신 실패')).not.toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: '다시 불러오기' })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: '다시 불러오기' }));
    await waitFor(() => expect(state.refetchStores).toHaveBeenCalledOnce());
    await waitFor(() => expect(waitingService.getBoard).toHaveBeenCalledTimes(3));
    expect(screen.getByRole('listitem', { name: '9번 대기 접수' })).toBe(row);
    view.unmount(); view.client.clear();
});

it('places a failed cached refresh in the list body with a full illustration state instead of a false empty result', async () => {
    const view = setup();
    await screen.findByText('대기 중인 팀이 없어요.');
    waitingService.getBoard.mockRejectedValueOnce(new Error('대기 명단 갱신 실패'));
    await act(async () => { await view.client.invalidateQueries({ queryKey: ['waiting', 1, 5] }); });
    const error = await screen.findByText('대기 명단 갱신 실패');
    expect(error).toHaveAttribute('data-compact', 'false');
    expect(screen.queryByText('대기 중인 팀이 없어요.')).toBeNull();
    const summary = view.container.querySelector('.reserve-waiting-summary');
    expect(summary.compareDocumentPosition(error) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(view.client.getQueryData(['waiting', 1, 5]).entries).toEqual([]);
    view.unmount(); view.client.clear();
});

it('keeps the cached board with an inline refresh failure instead of a false empty result', async () => {
    const cached = board([{ ...entry(9), displayName: '기존 대기 손님' }]);
    waitingService.getBoard.mockResolvedValue(cached);
    const view = setup();
    const row = await screen.findByRole('listitem', { name: '9번 대기 접수' });
    waitingService.getBoard.mockRejectedValueOnce(new Error('대기 명단 갱신 실패'));
    await act(async () => { await view.client.invalidateQueries({ queryKey: ['waiting', 1, 5] }); });
    const error = await screen.findByText('대기 명단 갱신 실패');
    expect(error).toHaveAttribute('data-compact', 'true');
    expect(screen.getByRole('listitem', { name: '9번 대기 접수' })).toBe(row);
    expect(row).toHaveTextContent('기존 대기 손님');
    expect(screen.queryByText('대기 중인 팀이 없어요.')).toBeNull();
    const summary = view.container.querySelector('.reserve-waiting-summary');
    expect(summary.compareDocumentPosition(error) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(view.client.getQueryData(['waiting', 1, 5])).toEqual(cached);
    view.unmount(); view.client.clear();
});

it.each([401, 403])('hides cached waiting details and blocks writes after access is denied (%s)', async status => {
    waitingService.getBoard.mockResolvedValue(board([{ ...entry(9), displayName: '보호할 대기 손님' }]));
    const view = setup();
    fireEvent.click(await screen.findByRole('button', { name: '9번 웨이팅 상세 보기' }));
    expect(await screen.findByRole('dialog')).toHaveTextContent('보호할 대기 손님');
    waitingService.getBoard.mockRejectedValueOnce(Object.assign(new Error('대기 명단 조회 권한 없음'), { status }));
    await act(async () => { await view.client.invalidateQueries({ queryKey: ['waiting', 1, 5] }); });
    expect(await screen.findByText('대기 명단 조회 권한 없음')).toHaveAttribute('data-compact', 'false');
    expect(screen.queryByRole('listitem', { name: '9번 대기 접수' })).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByText('보호할 대기 손님')).toBeNull();
    expect(screen.getByRole('button', { name: '대기 접수' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '접수 중지' })).toBeDisabled();
    expect(waitingService.create).not.toHaveBeenCalled();
    expect(waitingService.updateStatus).not.toHaveBeenCalled();
    expect(waitingService.updateIntake).not.toHaveBeenCalled();
    view.unmount(); view.client.clear();
});

it('does not claim a zero-team count or allow intake writes when the first board lookup fails', async () => {
    waitingService.getBoard.mockRejectedValue(new Error('최초 조회 실패'));
    const view = setup();
    expect(await screen.findByText('최초 조회 실패')).toHaveAttribute('data-compact', 'false');
    expect(screen.getByText('대기 현황을 확인하지 못했어요.')).toBeInTheDocument();
    expect(screen.queryByText(/대기 0팀/)).toBeNull();
    expect(screen.getByRole('button', { name: '대기 접수' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '접수 중지' })).toBeDisabled();
    expect(waitingService.updateIntake).not.toHaveBeenCalled();
    view.unmount(); view.client.clear();
});

it('pauses new intake while keeping existing call actions and preserves the chosen intake mode on resume', async () => {
    const activeBoard = { ...board([entry(1)]), waitingIntakeMode: 'BOTH', waitingPaused: false };
    const pausedBoard = { ...activeBoard, waitingPaused: true };
    waitingService.getBoard.mockResolvedValue(activeBoard);
    waitingService.updateIntake.mockImplementation((_id, paused) => {
        const saved = paused ? pausedBoard : activeBoard;
        waitingService.getBoard.mockResolvedValue(saved);
        return Promise.resolve(saved);
    });
    const view = setup();
    const qr = await screen.findByRole('button', { name: '현장 접수 QR' });
    expect(qr.closest('.reserve-waiting-board-info')).toHaveTextContent('대기 명단');
    expect(qr).not.toBeDisabled();
    expect(view.container.querySelectorAll('.reserve-waiting-summary .reserve-waiting-actions button')).toHaveLength(2);
    fireEvent.click(await screen.findByRole('button', { name: '접수 중지' }));
    await screen.findByRole('button', { name: '접수 시작' });
    expect(waitingService.updateIntake).toHaveBeenLastCalledWith(5, true, expect.any(AbortSignal));
    expect(screen.getByRole('button', { name: '현장 접수 QR' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '대기 접수' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '1번 호출' })).not.toBeDisabled();
    expect(view.client.getQueryData(['waiting', 1, 5]).waitingIntakeMode).toBe('BOTH');
    fireEvent.click(screen.getByRole('button', { name: '접수 시작' }));
    await screen.findByRole('button', { name: '접수 중지' });
    expect(waitingService.updateIntake).toHaveBeenLastCalledWith(5, false, expect.any(AbortSignal));
    expect(screen.getByRole('button', { name: '현장 접수 QR' })).not.toBeDisabled();
    expect(screen.getByRole('button', { name: '대기 접수' })).not.toBeDisabled();
    view.unmount(); view.client.clear();
});

it('blocks duplicate submissions, reuses the retry ID and changes it only after an input edit', async () => {
    const uuid = vi.spyOn(crypto, 'randomUUID').mockReturnValueOnce('a4312550-4294-4af2-b069-2797f8f81b77')
        .mockReturnValueOnce('a4312550-4294-4af2-b069-2797f8f81b78');
    let rejectFirst;
    waitingService.create.mockImplementationOnce(() => new Promise((_, reject) => { rejectFirst = reject; }))
        .mockRejectedValueOnce(new Error('일시적인 실패')).mockResolvedValueOnce(entry(1));
    const view = setup();
    fireEvent.click(await screen.findByRole('button', { name: '대기 접수' }));
    const submit = screen.getByRole('button', { name: '접수하기' });
    fireEvent.click(submit); fireEvent.click(submit);
    expect(waitingService.create).toHaveBeenCalledTimes(1);
    await act(async () => rejectFirst(new Error('응답 유실')));
    await waitFor(() => expect(submit).not.toBeDisabled());
    fireEvent.click(submit);
    await waitFor(() => expect(state.error).toHaveBeenCalledTimes(2));
    expect(waitingService.create.mock.calls[1][1].clientRequestId).toBe(waitingService.create.mock.calls[0][1].clientRequestId);
    fireEvent.change(screen.getByRole('textbox', { name: '대기 표시 이름' }), { target: { value: '새 접수' } });
    fireEvent.click(submit);
    await waitFor(() => expect(state.success).toHaveBeenCalledTimes(1));
    expect(waitingService.create.mock.calls[2][1]).toMatchObject({ displayName: '새 접수', partySize: 1,
        clientRequestId: 'a4312550-4294-4af2-b069-2797f8f81b78' });
    expect(uuid).toHaveBeenCalledTimes(2);
    view.unmount(); view.client.clear();
});

it('접수 취소 요청이 끝나기 전까지 호출을 잠그되 호출 스피너는 띄우지 않아요', async () => {
    waitingService.getBoard.mockResolvedValue(board([entry(1)]));
    const pending = Promise.withResolvers();
    waitingService.updateStatus.mockReturnValueOnce(pending.promise);
    const view = setup();
    const call = await screen.findByRole('button', { name: '1번 호출' });
    fireEvent.click(screen.getByRole('button', { name: '1번 접수 취소' }));
    act(() => { void state.confirm.mock.calls[0][0].onOk(); });
    expect(call).toBeDisabled();
    expect(call).not.toHaveAttribute('aria-busy');
    expect(waitingService.updateStatus).toHaveBeenCalledWith(5, 1, 'CANCELLED', expect.any(AbortSignal));
    await act(async () => pending.resolve(entry(1, 'CANCELLED')));
    view.unmount(); view.client.clear();
});

it('keeps finished entries read-only and ignores old confirmations and write responses after an account switch', async () => {
    waitingService.getBoard.mockImplementation(storeId => Promise.resolve(storeId === 5 ? board([entry(1), entry(2, 'SEATED')])
        : { storeId, businessDate: '2026-10-04', entries: [] }));
    let finish;
    waitingService.create.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const view = setup();
    await screen.findByRole('listitem', { name: '1번 대기 접수' });
    fireEvent.click(screen.getByRole('button', { name: '웨이팅 필터' }));
    fireEvent.click(await screen.findByRole('radio', { name: '전체 상태' }));
    fireEvent.click(screen.getByRole('button', { name: '적용' }));
    const finished = within(await screen.findByRole('listitem', { name: '2번 대기 접수' }));
    expect(finished.getAllByRole('button')).toHaveLength(1);
    expect(finished.getByRole('button', { name: '2번 웨이팅 상세 보기' })).toBeInTheDocument();
    expect(finished.queryByRole('button', { name: /호출|입장|취소/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '1번 접수 취소' }));
    const oldConfirmation = state.confirm.mock.calls[0][0];
    fireEvent.click(screen.getByRole('button', { name: '대기 접수' }));
    fireEvent.click(screen.getByRole('button', { name: '접수하기' }));
    const signal = waitingService.create.mock.calls[0][2];
    state.revision = 2; state.stores = [{ id: 6, name: '가게 B' }];
    await act(async () => view.updateActor());
    expect(signal.aborted).toBe(true);
    await act(async () => { await oldConfirmation.onOk(); finish({ ...entry(3), displayName: '이전 계정' }); });
    await screen.findByText('선택한 상태의 대기 접수가 없어요.');
    expect(waitingService.updateStatus).not.toHaveBeenCalled();
    expect(state.success).not.toHaveBeenCalled();
    expect(state.error).not.toHaveBeenCalled();
    expect(view.client.getQueryData(['waiting', 2, 6]).entries).toEqual([]);
    expect(screen.queryByText('이전 계정')).toBeNull();
    view.unmount(); view.client.clear();
});

it('가게와 상태를 함께 바꿀 때 이전 명단을 비우고 필터 버튼은 유지해요', async () => {
    state.stores = [{ id: 5, name: '가게 A' }, { id: 6, name: '가게 B' }];
    let finish;
    waitingService.getBoard.mockResolvedValueOnce(board([entry(1)]))
        .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const view = setup();
    await screen.findByRole('listitem', { name: '1번 대기 접수' });
    const filters = screen.getByRole('button', { name: '웨이팅 필터' });
    fireEvent.click(filters);
    fireEvent.click(await screen.findByRole('radio', { name: '가게 B' }));
    fireEvent.click(screen.getByRole('radio', { name: '입장 완료' }));
    expect(waitingService.getBoard).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: '적용' }));
    await waitFor(() => expect(waitingService.getBoard).toHaveBeenLastCalledWith(6, expect.any(AbortSignal)));
    expect(screen.getByRole('button', { name: '웨이팅 필터' })).toBe(filters);
    expect(screen.queryByRole('listitem', { name: '1번 대기 접수' })).toBeNull();
    await act(async () => finish({ ...board([{ ...entry(2, 'SEATED'), storeId: 6 }, { ...entry(3), storeId: 6 }]), storeId: 6 }));
    expect(await screen.findByRole('listitem', { name: '2번 대기 접수' })).toBeInTheDocument();
    expect(screen.queryByRole('listitem', { name: '3번 대기 접수' })).toBeNull();
    expect(waitingService.getBoard).toHaveBeenCalledTimes(2);
    view.unmount(); view.client.clear();
});

it('filters the loaded board by name and waiting number without issuing another network request', async () => {
    waitingService.getBoard.mockResolvedValue(board([
        { ...entry(1), displayName: '김손님' },
        { ...entry(2), displayName: '이손님' },
        { ...entry(3, 'SEATED'), displayName: '종료 손님' },
    ]));
    const view = setup();
    await screen.findByRole('listitem', { name: '1번 대기 접수' });
    const search = screen.getByPlaceholderText('이름, 대기번호로 검색');
    fireEvent.change(search, { target: { value: '김손님' } });
    expect(screen.getByRole('listitem', { name: '1번 대기 접수' })).toBeInTheDocument();
    expect(screen.queryByRole('listitem', { name: '2번 대기 접수' })).toBeNull();
    fireEvent.change(search, { target: { value: '2번' } });
    expect(screen.getByRole('listitem', { name: '2번 대기 접수' })).toBeInTheDocument();
    expect(screen.queryByRole('listitem', { name: '1번 대기 접수' })).toBeNull();
    fireEvent.change(search, { target: { value: '없는 이름' } });
    expect(screen.getByText('검색에 맞는 대기 접수가 없어요.')).toBeInTheDocument();
    fireEvent.change(search, { target: { value: '' } });
    expect(screen.queryByRole('listitem', { name: '3번 대기 접수' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '웨이팅 필터' }));
    fireEvent.click(await screen.findByRole('radio', { name: '입장 완료' }));
    expect(screen.queryByRole('listitem', { name: '3번 대기 접수' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '적용' }));
    expect(await screen.findByRole('listitem', { name: '3번 대기 접수' })).toBeInTheDocument();
    expect(screen.queryByRole('listitem', { name: '1번 대기 접수' })).toBeNull();
    expect(screen.queryByRole('region', { name: '오늘 종료된 대기 접수' })).toBeNull();
    expect(waitingService.getBoard).toHaveBeenCalledTimes(1);
    view.unmount(); view.client.clear();
});
