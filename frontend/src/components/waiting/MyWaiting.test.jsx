import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation, useSearchParams } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import MyWaiting from './MyWaiting';
import waitingService from '../../services/waitingService';
import { normalizeListQueryParams } from '../../utils/listQueryParams';

const auth = vi.hoisted(() => ({ isLoggedIn: true, sessionRevision: 1, user: { id: 7 } }));
const feedback = vi.hoisted(() => ({ confirm: vi.fn(), success: vi.fn(), error: vi.fn(), warning: vi.fn() }));
vi.mock('../../services/waitingService', () => ({ default: { getMine: vi.fn(), remove: vi.fn() } }));
vi.mock('../../store/useAuthStore', () => {
    const read = () => auth;
    const hook = selector => selector ? selector(read()) : read();
    hook.getState = read;
    hook.subscribe = () => () => {};
    return { default: hook };
});
vi.mock('../../hooks/useMessage', () => ({ default: () => ({ message: feedback, confirm: feedback.confirm }) }));
vi.mock('./WaitingQrModal', () => ({ default: ({ open, entryId }) => open ? <div role="dialog">입장 QR {entryId}</div> : null }));
const clients = new Set();
afterEach(() => {
    vi.unstubAllGlobals(); waitingService.getMine.mockReset(); waitingService.remove.mockReset();
    Object.values(feedback).forEach(mock => mock.mockReset());
    clients.forEach(client => client.clear()); clients.clear();
    Object.assign(auth, { isLoggedIn: true, sessionRevision: 1, user: { id: 7 } });
});

function LocationProbe() {
    const location = useLocation();
    const [, setParams] = useSearchParams();
    return <><output data-testid="waiting-search-params">{location.search}</output>
        <button type="button" onClick={() => setParams(current => {
            const next = new URLSearchParams(current); next.set('waitingPage', '9'); return next;
        })}>페이지 9로 이동</button></>;
}
const pageWith = (name, total = 1, status = 'WAITING') => ({ content: [{
    entry: { id: 12, storeId: 31, entryNumber: 4, partySize: 2, status }, storeName: name, storeImageUrl: 'https://images.example.test/fixture-waiting.jpg', teamsAhead: 3,
}], page: { totalElements: total } });
const deferred = () => {
    let resolve;
    const promise = new Promise(done => { resolve = done; });
    return { promise, resolve };
};
const showMine = (path = '/my-reservations?tab=waiting&view=list') => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    clients.add(client);
    const element = () => <QueryClientProvider client={client}><MemoryRouter initialEntries={[path]}>
        <MyWaiting /><LocationProbe />
    </MemoryRouter></QueryClientProvider>;
    const view = render(element());
    return { ...view, client, rerenderAuth: () => view.rerender(element()) };
};
const currentParams = () => new URLSearchParams(screen.getByTestId('waiting-search-params').textContent);

it('내 웨이팅의 잘못된 페이지를 첫 조회와 주소에 똑같이 적용해요', async () => {
    waitingService.getMine.mockResolvedValue(pageWith('선택한 웨이팅', 41));
    showMine('/my-reservations?tab=waiting&waitingPage=02&waitingStatus=CALLED&waitingKeyword=비공개');
    await screen.findByText('선택한 웨이팅');
    expect(currentParams().get('waitingPage')).toBe('1');
    expect(currentParams().has('waitingKeyword')).toBe(false);
    expect(waitingService.getMine.mock.calls.map(([page]) => page)).toEqual([0]);
});

it('refreshes my waiting on a live signal and removes entry QR after seating without a page reload', async () => {
    const streams = [];
    class Source {
        listeners = {}; close = vi.fn();
        constructor() { streams.push(this); }
        addEventListener(name, listener) { this.listeners[name] = listener; }
    }
    vi.stubGlobal('EventSource', Source);
    let status = 'WAITING';
    waitingService.getMine.mockImplementation(async () => ({ content: [{
        entry: { id: 12, storeId: 31, entryNumber: 4, partySize: 2, status }, storeName: '가게', teamsAhead: 3,
    }], page: { totalElements: 1 } }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    const view = render(<QueryClientProvider client={client}><MemoryRouter><MyWaiting /></MemoryRouter></QueryClientProvider>);
    await screen.findByText('내 앞에 3팀이 있어요.');
    expect(screen.queryByRole('button', { name: '입장 QR' })).toBeNull();
    status = 'CALLED';
    await act(async () => streams[0].listeners['waiting-changed']());
    fireEvent.click(await screen.findByRole('button', { name: '입장 QR' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('입장 QR 12');
    status = 'SEATED';
    await act(async () => streams[0].listeners['waiting-changed']());
    await screen.findByText('입장 완료');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.queryByRole('button', { name: '취소' })).toBeNull();
    view.unmount(); expect(streams[0].close).toHaveBeenCalledOnce(); client.clear();
});

it('reuses the reservation toolbar with an adjacent server count and only recent or oldest waiting sorts', async () => {
    waitingService.getMine.mockResolvedValue(pageWith('서버가 고른 웨이팅', 41, 'CALLED'));
    const { container } = showMine('/my-reservations?tab=waiting&view=list&status=CONFIRMED&sort=visit&waitingStatus=CALLED&waitingSort=oldest&waitingPage=2');
    await screen.findByText('서버가 고른 웨이팅');
    expect(waitingService.getMine).toHaveBeenCalledWith(1, expect.anything(), { keyword: '', status: 'CALLED', sort: 'oldest' });
    const filter = screen.getByRole('button', { name: '내 웨이팅 목록 필터' });
    const toolbar = filter.closest('.reserve-reservation-filters');
    expect(toolbar.querySelector('.reserve-store-view-toggle').nextElementSibling).toHaveTextContent('41건');
    const transition = vi.fn(() => ({ cancel: vi.fn() }));
    container.querySelector('.reserve-list-view-motion').animate = transition;
    expect(container.querySelector('.reserve-filter-toolbar-secondary input')).toBe(screen.getByPlaceholderText('가게명, 대기번호로 검색'));
    fireEvent.click(filter);
    const order = within(await screen.findByRole('radiogroup', { name: '웨이팅 정렬' }));
    expect(order.getByRole('radio', { name: '오래된 접수순' })).toBeChecked();
    expect(order.getAllByRole('radio')).toHaveLength(2);
    expect(order.queryByRole('radio', { name: '방문일 빠른순' })).toBeNull();
    fireEvent.click(order.getByRole('radio', { name: '최신 접수순' }));
    fireEvent.click(screen.getByRole('radio', { name: '대기 중' }));
    expect(waitingService.getMine).toHaveBeenCalledTimes(1);
    expect(currentParams().get('waitingPage')).toBe('2');
    expect(transition).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '적용' }));
    await waitFor(() => expect(waitingService.getMine).toHaveBeenCalledWith(0, expect.anything(), { keyword: '', status: 'WAITING', sort: 'recent' }));
    expect(waitingService.getMine).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(transition).toHaveBeenCalledOnce());
    expect(currentParams().get('status')).toBe('CONFIRMED');
    expect(currentParams().get('sort')).toBe('visit');
    expect(currentParams().get('waitingPage')).toBe('1');
    expect(currentParams().get('waitingStatus')).toBe('WAITING');
    fireEvent.click(screen.getByRole('button', { name: '사진형 보기로 전환' }));
    expect(currentParams().get('waitingStatus')).toBe('WAITING');
    expect(currentParams().get('view')).toBe('cards');
});

it.each([['list', '.reserve-reservation-row'], ['cards', '.reserve-reservation-summary-card']])(
    'shows waiting in the same reservation layout with the store image (%s)', async (view, selector) => {
        waitingService.getMine.mockResolvedValue(pageWith('사진이 있는 가게'));
        showMine('/my-reservations?tab=waiting&view=' + view);
        const button = await screen.findByRole('button', { name: '사진이 있는 가게 4번 웨이팅 상세 보기' });
        const item = button.closest(selector);
        expect(item).not.toBeNull();
        expect(item.querySelector('img')).toHaveAttribute('src', 'https://images.example.test/fixture-waiting.jpg');
        expect(within(item).getByText('내 앞에 3팀이 있어요.')).toBeInTheDocument();
        expect(within(item).getByText('대기 중')).not.toHaveClass('reserve-waiting-status');
        expect(within(item).getByRole('button', { name: '취소' })).toHaveClass('reserve-btn--ghost-sm-danger');
        expect(within(item).queryByRole('button', { name: '삭제' })).toBeNull();
        expect(item).not.toHaveTextContent('0원');
    },
);

it.each(['list', 'cards'])('removes a cancelled waiting from my history after confirmation (%s)', async view => {
    waitingService.getMine.mockResolvedValueOnce(pageWith('취소한 가게', 1, 'CANCELLED'))
        .mockResolvedValue({ content: [], page: { totalElements: 0 } });
    waitingService.remove.mockResolvedValue(null);
    showMine('/my-reservations?tab=waiting&view=' + view);
    const button = await screen.findByRole('button', { name: '삭제' });
    expect(button).toHaveClass('reserve-btn--ghost-sm');
    fireEvent.click(button);
    const confirmation = feedback.confirm.mock.lastCall[0];
    expect(confirmation.content).toContain('가게의 접수 기록은 남아요.');
    expect(waitingService.remove).not.toHaveBeenCalled();
    await act(async () => { await confirmation.onOk(); });
    expect(waitingService.remove).toHaveBeenCalledExactlyOnceWith(12, expect.any(AbortSignal));
    expect(screen.queryByText('취소한 가게')).toBeNull();
    expect(screen.queryByRole('button', { name: '삭제' })).toBeNull();
    expect(feedback.success).toHaveBeenCalledWith('내 웨이팅에서 삭제했어요.');
});

it('discards an open waiting deletion confirmation when the account changes', async () => {
    waitingService.getMine.mockResolvedValue(pageWith('취소한 가게', 1, 'CANCELLED'));
    showMine();
    fireEvent.click(await screen.findByRole('button', { name: '삭제' }));
    const confirmation = feedback.confirm.mock.lastCall[0];
    Object.assign(auth, { sessionRevision: 2, user: { id: 8 } });
    await act(async () => { await confirmation.onOk(); });
    expect(waitingService.remove).not.toHaveBeenCalled();
});

it('keeps the focused search field while only pending results become skeletons', async () => {
    const request = deferred();
    waitingService.getMine.mockResolvedValueOnce(pageWith('이전 내 웨이팅', 60)).mockReturnValue(request.promise);
    showMine('/my-reservations?tab=waiting&view=list&waitingPage=3&status=CONFIRMED&sort=oldest');
    await screen.findByText('이전 내 웨이팅');
    const input = screen.getByPlaceholderText('가게명, 대기번호로 검색'); input.focus();
    fireEvent.change(input, { target: { value: '새 가게' } });
    expect(screen.getByText('이전 내 웨이팅')).toBeInTheDocument();
    expect(waitingService.getMine).toHaveBeenCalledTimes(1);
    fireEvent.submit(input.closest('form'));
    expect(screen.getByRole('status', { name: '내 웨이팅 목록을 불러오는 중' })).toBeInTheDocument();
    expect(screen.queryByText('이전 내 웨이팅')).toBeNull();
    await waitFor(() => expect(waitingService.getMine).toHaveBeenCalledWith(0, expect.anything(), { keyword: '새 가게', status: 'ALL', sort: 'recent' }));
    expect(waitingService.getMine).toHaveBeenCalledTimes(2);
    expect(screen.getByPlaceholderText('가게명, 대기번호로 검색')).toBe(input);
    expect(input).toHaveFocus(); expect(input).toBeEnabled();
    expect(screen.queryByText('이전 내 웨이팅')).toBeNull();
    expect(screen.getByRole('status', { name: '내 웨이팅 목록을 불러오는 중' })).toBeInTheDocument();
    expect(currentParams().get('waitingPage')).toBe('1');
    expect(currentParams().get('status')).toBe('CONFIRMED');
    expect(currentParams().get('sort')).toBe('oldest');
    await act(async () => request.resolve(pageWith('새 가게', 1)));
    await screen.findByRole('button', { name: '새 가게 4번 웨이팅 상세 보기' });
    expect(screen.queryByText('이전 내 웨이팅')).toBeNull();
});

it('does not correct a new waiting page using placeholder totals from an earlier page', async () => {
    const request = deferred();
    waitingService.getMine.mockResolvedValueOnce(pageWith('앞 페이지', 1)).mockReturnValue(request.promise);
    showMine(); await screen.findByText('앞 페이지');
    fireEvent.click(screen.getByRole('button', { name: '페이지 9로 이동' }));
    await waitFor(() => expect(waitingService.getMine).toHaveBeenCalledWith(8, expect.anything(), { keyword: '', status: 'ALL', sort: 'recent' }));
    expect(currentParams().get('waitingPage')).toBe('9');
    expect(screen.queryByText('앞 페이지')).toBeNull();
    expect(screen.getByRole('status', { name: '내 웨이팅 목록을 불러오는 중' })).toBeInTheDocument();
    await act(async () => request.resolve(pageWith('아홉 번째 페이지', 180)));
    await screen.findByText('아홉 번째 페이지');
    expect(currentParams().get('waitingPage')).toBe('9');
});

it('keeps manual reload spinning and blocked until it finishes while retaining the list', async () => {
    const request = deferred();
    waitingService.getMine.mockResolvedValueOnce(pageWith('갱신 전')).mockReturnValue(request.promise);
    showMine(); await screen.findByText('갱신 전');
    const search = screen.getByPlaceholderText('가게명, 대기번호로 검색');
    const refresh = screen.getByRole('button', { name: '새로고침' }); fireEvent.click(refresh);
    await waitFor(() => expect(waitingService.getMine).toHaveBeenCalledTimes(2));
    expect(refresh).toBeDisabled(); expect(refresh.querySelector('.anticon-spin')).not.toBeNull();
    expect(screen.getByPlaceholderText('가게명, 대기번호로 검색')).toBe(search);
    expect(search).toBeEnabled();
    expect(screen.getByText('갱신 전')).toBeInTheDocument();
    fireEvent.click(refresh); expect(waitingService.getMine).toHaveBeenCalledTimes(2);
    await act(async () => request.resolve(pageWith('갱신 후')));
    await screen.findByText('갱신 후');
    await waitFor(() => expect(screen.getByPlaceholderText('가게명, 대기번호로 검색')).toBeEnabled());
    expect(refresh.querySelector('.anticon-spin')).toBeNull();
});

it.each([
    { name: 'empty cache and 503', hasRows: false, status: 503 },
    { name: 'nonempty cache and 503', hasRows: true, status: 503 },
    ...[401, 403, 404, 410].map(status => ({ name: `nonempty cache and ${status}`, hasRows: true, status })),
])('keeps the waiting toolbar and shows only permitted cached content after $name', async ({ hasRows, status }) => {
    waitingService.getMine.mockResolvedValueOnce(hasRows ? pageWith('기존 개인 웨이팅', 1, 'CALLED')
        : { content: [], page: { totalElements: 0 } })
        .mockRejectedValueOnce(Object.assign(new Error('read unavailable'), { status }));
    const view = showMine('/my-reservations?tab=waiting&view=cards&waitingStatus=CALLED&waitingSort=oldest&waitingKeyword=유지할검색');
    const trigger = hasRows ? await screen.findByRole('button', { name: '기존 개인 웨이팅 4번 웨이팅 상세 보기' }) : null;
    if (!hasRows) await screen.findByText('조건에 맞는 웨이팅이 없어요.');
    const toolbar = screen.getByLabelText('내 웨이팅 목록 필터');
    const search = screen.getByPlaceholderText('가게명, 대기번호로 검색');
    const params = currentParams().toString();
    fireEvent.change(search, { target: { value: '유지할검색' } });
    expect(currentParams().has('waitingKeyword')).toBe(false);
    if (hasRows && status !== 503) {
        fireEvent.click(trigger);
        expect(await screen.findByRole('dialog')).toHaveTextContent('기존 개인 웨이팅');
    }
    await act(async () => { await view.client.invalidateQueries({ queryKey: ['waiting', 1, 'my', 7] }); });
    const error = await screen.findByRole('alert');
    if (status !== 503) expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(error.classList.contains('reserve-data-state--compact')).toBe(hasRows && status === 503);
    expect(screen.queryByText('조건에 맞는 웨이팅이 없어요.')).toBeNull();
    expect(screen.queryByText('대기 중인 웨이팅이 없어요.')).toBeNull();
    if (hasRows && status === 503) {
        expect(screen.getByRole('button', { name: '기존 개인 웨이팅 4번 웨이팅 상세 보기' })).toBe(trigger);
    } else {
        expect(screen.queryByRole('list', { name: '내 웨이팅 목록' })).toBeNull();
        expect(screen.queryByText('기존 개인 웨이팅')).toBeNull();
    }
    expect(screen.getByLabelText('내 웨이팅 목록 필터')).toBe(toolbar);
    expect(screen.getByPlaceholderText('가게명, 대기번호로 검색')).toBe(search);
    expect(search).toHaveValue('유지할검색');
    expect(search).toBeEnabled();
    expect(screen.getByRole('button', { name: '목록형 보기로 전환' })).toHaveAttribute('data-view', 'cards');
    expect(currentParams().toString()).toBe(params);
    expect(waitingService.getMine).toHaveBeenCalledTimes(2);
    if (status !== 503) {
        waitingService.getMine.mockResolvedValueOnce(pageWith('복구된 개인 웨이팅', 1, 'CALLED'));
        await act(async () => { await view.client.invalidateQueries({ queryKey: ['waiting', 1, 'my', 7] }); });
        expect(await screen.findByRole('button', { name: '복구된 개인 웨이팅 4번 웨이팅 상세 보기' })).toBeInTheDocument();
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(screen.queryByText('기존 개인 웨이팅')).toBeNull();
        expect(currentParams().toString()).toBe(params);
        expect(waitingService.getMine).toHaveBeenCalledTimes(3);
    }
    fireEvent.click(toolbar);
    expect(await screen.findByRole('radio', { name: '호출됨' })).toBeChecked();
    expect(screen.getByRole('radio', { name: '오래된 접수순' })).toBeChecked();
});

it('removes an open entry QR after a forbidden refresh of the cached personal waiting list', async () => {
    waitingService.getMine.mockResolvedValueOnce(pageWith('보호할 호출 가게', 1, 'CALLED'))
        .mockRejectedValueOnce(Object.assign(new Error('forbidden'), { status: 403 }));
    const view = showMine();
    fireEvent.click(await screen.findByRole('button', { name: '입장 QR' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('입장 QR 12');
    await act(async () => { await view.client.invalidateQueries({ queryKey: ['waiting', 1, 'my', 7] }); });
    expect(await screen.findByRole('alert')).not.toHaveClass('reserve-data-state--compact');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('button', { name: '입장 QR' })).toBeNull();
    expect(screen.queryByText('보호할 호출 가게')).toBeNull();
    waitingService.getMine.mockResolvedValueOnce(pageWith('다시 조회한 호출 가게', 1, 'CALLED'));
    await act(async () => { await view.client.invalidateQueries({ queryKey: ['waiting', 1, 'my', 7] }); });
    expect(await screen.findByRole('button', { name: '입장 QR' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(waitingService.getMine).toHaveBeenCalledTimes(3);
});

it('never borrows a previous session list or applies its late manual reload to a new owner', async () => {
    const oldReload = deferred(); const newOwner = deferred();
    waitingService.getMine.mockResolvedValueOnce(pageWith('이전 계정의 웨이팅'))
        .mockReturnValueOnce(oldReload.promise).mockReturnValue(newOwner.promise);
    const view = showMine(); await screen.findByText('이전 계정의 웨이팅');
    fireEvent.click(screen.getByRole('button', { name: '새로고침' }));
    await waitFor(() => expect(waitingService.getMine).toHaveBeenCalledTimes(2));
    Object.assign(auth, { sessionRevision: 2, user: { id: 8 } }); view.rerenderAuth();
    await waitFor(() => expect(waitingService.getMine).toHaveBeenCalledTimes(3));
    expect(screen.queryByText('이전 계정의 웨이팅')).toBeNull();
    expect(screen.getByRole('status', { name: '내 웨이팅을 불러오는 중' })).toBeInTheDocument();
    await act(async () => oldReload.resolve(pageWith('늦게 온 이전 계정')));
    expect(screen.queryByText('늦게 온 이전 계정')).toBeNull();
    await act(async () => newOwner.resolve(pageWith('새 계정의 웨이팅')));
    await screen.findByText('새 계정의 웨이팅');
    expect(screen.getByPlaceholderText('가게명, 대기번호로 검색')).toBeEnabled();
    expect(screen.getByRole('button', { name: '새로고침' }).querySelector('.anticon-spin')).toBeNull();
});

it('keeps search focus after a failed initial request instead of replacing the toolbar on a new filter', async () => {
    const request = deferred();
    waitingService.getMine.mockRejectedValueOnce(new Error('offline')).mockReturnValue(request.promise);
    showMine();
    const input = await screen.findByPlaceholderText('가게명, 대기번호로 검색'); input.focus();
    fireEvent.change(input, { target: { value: '다시 검색' } });
    expect(waitingService.getMine).toHaveBeenCalledTimes(1);
    fireEvent.submit(input.closest('form'));
    await waitFor(() => expect(waitingService.getMine).toHaveBeenCalledWith(0, expect.anything(), { keyword: '다시 검색', status: 'ALL', sort: 'recent' }));
    expect(screen.getByPlaceholderText('가게명, 대기번호로 검색')).toBe(input);
    expect(input).toHaveFocus(); expect(input).toBeEnabled();
    expect(screen.queryByRole('status', { name: '내 웨이팅을 불러오는 중' })).toBeNull();
    expect(screen.getByRole('status', { name: '내 웨이팅 목록을 불러오는 중' })).toBeInTheDocument();
    await act(async () => request.resolve({ content: [], page: { totalElements: 0 } }));
    await screen.findByText('조건에 맞는 웨이팅이 없어요.');
});

it('normalizes waiting keys independently while preserving the existing reservation options', () => {
    const input = new URLSearchParams('tab=waiting&waitingPage=3&waitingStatus=CALLED&waitingSort=oldest&waitingKeyword=가게&status=CONFIRMED&sort=visit');
    const result = normalizeListQueryParams('/my-reservations', input);
    expect(result.toString()).toBe('tab=waiting&view=list&status=CONFIRMED&sort=visit&waitingStatus=CALLED&waitingSort=oldest&waitingPage=3');
    expect(result.has('waitingKeyword')).toBe(false);
    const invalid = normalizeListQueryParams('/my-reservations', new URLSearchParams({
        tab: 'waiting', waitingStatus: 'CONFIRMED', waitingSort: 'visit', waitingKeyword: '가'.repeat(101), waitingPage: '100001',
        status: 'CONFIRMED', sort: 'visit',
    }));
    expect(invalid.get('waitingStatus')).toBe('all');
    expect(invalid.get('waitingSort')).toBe('recent');
    expect(invalid.get('waitingPage')).toBe('1');
    expect(invalid.has('waitingKeyword')).toBe(false);
    expect(invalid.get('status')).toBe('CONFIRMED'); expect(invalid.get('sort')).toBe('visit');
    expect(invalid.get('tab')).toBe('waiting');
    expect(normalizeListQueryParams('/my-favorites', input).has('waitingStatus')).toBe(false);
});

it('opens a waiting detail, updates its status from the own list and removes it across an account boundary', async () => {
    const own = pageWith('내 접수 가게');
    own.content[0].storePublicId = '00000000-0000-4000-8000-000000000031';
    Object.assign(own.content[0].entry, {
        businessDate: '2026-10-10', createdAt: '2026-10-10T01:30:00Z', displayName: '내 이름',
    });
    waitingService.getMine.mockResolvedValue(own);
    const view = showMine();
    fireEvent.click(await screen.findByRole('button', { name: '내 접수 가게 4번 웨이팅 상세 보기' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('대기 중')).not.toHaveClass('reserve-waiting-status');
    expect(document.querySelector('.reserve-booking-store-link')).toHaveAttribute('href', '/store/' + own.content[0].storePublicId);
    expect(within(dialog).getByText('내 이름')).toBeInTheDocument();
    expect(within(dialog).getByText('내 앞에 3팀이 있어요.')).toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: '가게 상세 보기' })).toHaveAttribute('href', '/store/00000000-0000-4000-8000-000000000031');
    expect(dialog).toHaveTextContent('2026-10-10');
    expect(dialog).toHaveTextContent('10:30');
    await act(async () => view.client.setQueriesData({ queryKey: ['waiting', 1, 'my', 7] }, {
        ...own, content: [{ ...own.content[0], entry: { ...own.content[0].entry, status: 'SEATED', finishedAt: '2026-10-10T02:00:00Z' } }],
    }));
    expect(await within(dialog).findByText('입장 완료')).not.toHaveClass('reserve-waiting-status');
    expect(dialog).toHaveTextContent('입장 시각');
    Object.assign(auth, { sessionRevision: 2, user: { id: 8 } });
    waitingService.getMine.mockResolvedValue(pageWith('다른 계정 가게'));
    view.rerenderAuth();
    await screen.findByText('다른 계정 가게');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByText('내 이름')).toBeNull();
});

it('opens entry QR without also opening waiting details', async () => {
    waitingService.getMine.mockResolvedValue(pageWith('호출 가게', 1, 'CALLED'));
    showMine();
    fireEvent.click(await screen.findByRole('button', { name: '입장 QR' }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('입장 QR 12');
    expect(screen.queryByText('웨이팅 상세')).toBeNull();
});
