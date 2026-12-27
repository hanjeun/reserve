import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import Waiting from './Waiting';
import { finishModalClose } from '../../test/finishModalClose';
import waitingService from '../../services/waitingService';
import { DiscoveryPreviewContext } from '../../components/layout/discoveryPreviewContext';
import useWaitingEvents from '../../hooks/useWaitingEvents';

const live = vi.hoisted(() => ({ present: false, connected: false, domains: [] }));
vi.mock('../../hooks/useLiveUpdatesStatus', () => ({ default: () => live }));
vi.mock('../../hooks/useWaitingEvents', () => ({ default: vi.fn() }));

vi.mock('../../services/waitingService', () => ({ default: { getStores: vi.fn() } }));
vi.mock('../../hooks/useDocumentTitle', () => ({ default: vi.fn() }));
vi.mock('../../components/store/StoreCard', () => ({ default: ({ store }) => <article>{store.name}</article> }));
vi.mock('../../components/store/StoreListRow', () => ({ default: ({ store }) => <article>{store.name}</article> }));
vi.mock('../../components/discovery/RegionSheet', () => ({ default: ({ open, value, onApply }) => open
    ? <section role="dialog" aria-label="지역 선택"><output>{value}</output><button onClick={() => onApply('경기 안산시')}>안산시 적용</button></section> : null }));

function Probe() {
    const location = useLocation(); const navigate = useNavigate();
    return <><output data-testid="route">{location.search}</output>
        <button onClick={() => navigate(location.pathname === '/waiting' ? '/other' : '/waiting')}>탭 이동</button></>;
}
const page = (name, total = 1) => ({ content: [{ id: 1, name }], page: { totalElements: total } });
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };
const show = (url = '/waiting', options = {}, preview = false) => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0, ...options } } });
    return { ...render(<QueryClientProvider client={client}>
        <DiscoveryPreviewContext.Provider value={preview}>
        <MemoryRouter initialEntries={[url]}><Probe /><Routes><Route path="/waiting" element={<Waiting />} />
            <Route path="/other" element={<div>다른 탭</div>} /></Routes></MemoryRouter>
        </DiscoveryPreviewContext.Provider></QueryClientProvider>), client };
};
const currentParams = () => new URLSearchParams(screen.getByTestId('route').textContent);

beforeEach(() => { vi.resetAllMocks(); sessionStorage.clear(); Object.assign(live, { present: false, connected: false, domains: [] }); });

it('공유 주소의 검색어와 페이지가 잘못되면 처음부터 유효한 조건으로만 조회해요', async () => {
    waitingService.getStores.mockResolvedValue(page('웨이팅 가게', 30));
    show('/waiting?status=OPEN&keyword=' + '가'.repeat(101) + '&page=2e0');
    await screen.findByText('웨이팅 가게');
    expect(waitingService.getStores).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ status: 'OPEN', keyword: '', page: 0 }), expect.any(AbortSignal));
    expect(currentParams().has('keyword')).toBe(false);
    expect(currentParams().get('page')).toBe('1');
});

it('shows the preview list without starting the waiting stream or 30-second refresh', async () => {
    vi.useFakeTimers();
    waitingService.getStores.mockResolvedValue(page('미리 보이는 웨이팅 가게'));
    const { unmount, client } = show('/waiting', {}, true);
    try {
        await act(async () => { await vi.advanceTimersByTimeAsync(10); });
        expect(screen.getByText('미리 보이는 웨이팅 가게')).toBeInTheDocument();
        await act(async () => { await vi.advanceTimersByTimeAsync(65_000); });
        expect(useWaitingEvents).toHaveBeenLastCalledWith(false);
        expect(waitingService.getStores).toHaveBeenCalledTimes(1);
    } finally {
        unmount();
        client.clear();
        vi.useRealTimers();
    }
});

it.each([false, true])('keeps manual refresh with the WAITING capability advertised (connected=%s)', async connected => {
    Object.assign(live, { present: true, connected, domains: ['WAITING'] });
    waitingService.getStores.mockResolvedValue(page('기존 웨이팅 가게'));
    show('/waiting?view=list&status=PAUSED');
    await screen.findByText('기존 웨이팅 가게');
    const calls = waitingService.getStores.mock.calls.length;
    fireEvent.click(screen.getByRole('button', { name: '새로고침' }));
    await waitFor(() => expect(waitingService.getStores).toHaveBeenCalledTimes(calls + 1));
    expect(screen.getByText('기존 웨이팅 가게')).toBeInTheDocument();
    expect(currentParams().get('view')).toBe('list');
    expect(currentParams().get('status')).toBe('PAUSED');
});

it.each([false, true])('keeps view and filters on refresh failure without declaring an empty cache successful (rows=%s)', async hasRows => {
    waitingService.getStores.mockResolvedValue({ content: hasRows ? [{ id: 1, name: '기존 가게' }] : [], page: { totalElements: hasRows ? 1 : 0 } });
    const { client } = show('/waiting?view=list&status=PAUSED&sort=reviewCount&page=1');
    if (hasRows) await screen.findByText('기존 가게');
    else await screen.findByText('접수 가능한 가게가 없어요.');
    const input = screen.getByPlaceholderText('웨이팅 가게 검색');
    waitingService.getStores.mockRejectedValue(Object.assign(new Error('offline'), { status: 503 }));
    await act(() => client.invalidateQueries({ queryKey: ['waiting-stores'] }));
    await screen.findByRole('button', { name: '다시 불러오기' });
    expect(screen.getByPlaceholderText('웨이팅 가게 검색')).toBe(input);
    expect(screen.getByRole('button', { name: '웨이팅 가게 필터' })).toHaveAttribute('aria-description', '웨이팅 접수 상태 접수 중지, 가게 정렬 리뷰순');
    expect(currentParams().get('view')).toBe('list');
    expect(screen.queryByText('접수 가능한 가게가 없어요.')).toBeNull();
    if (hasRows) {
        expect(screen.getByText('기존 가게')).toBeInTheDocument();
        expect(screen.getByRole('alert')).toHaveTextContent('이전에 불러온 웨이팅 가게 목록을 보여드리고 있어요.');
        expect(screen.getByRole('alert')).toHaveTextContent('서버에서 요청을 처리하지 못했어요.');
    } else {
        expect(screen.getByRole('alert')).toHaveTextContent('서버에서 웨이팅 가게를 처리하지 못했어요. 잠시 후 다시 시도해주세요.');
        expect(screen.getAllByRole('alert')).toHaveLength(1);
        expect(screen.getByText('목록 확인 필요')).toBeInTheDocument();
    }
});

it('reserves the view/count and right-hand controls without interactive filters on the first request', () => {
    waitingService.getStores.mockReturnValue(new Promise(() => {}));
    const { container } = show();
    expect(screen.getByRole('status', { name: '웨이팅 가게를 불러오는 중' })).toHaveAttribute('aria-busy', 'true');
    const toolbar = container.querySelector('.reserve-explore-filters');
    expect(toolbar).toHaveAttribute('aria-hidden', 'true');
    expect(toolbar.querySelector('.reserve-explore-filter-controls')).not.toBeNull();
    expect(toolbar.querySelectorAll('.reserve-explore-filter-controls .reserve-icon-tool--skeleton')).toHaveLength(2);
    expect(toolbar.querySelector('.reserve-explore-filter-controls [data-icon-kind="navigation"]')).toBeInTheDocument();
    expect(toolbar.querySelector('button,input')).toBeNull();
    expect(screen.queryByText('접수 가능한 가게가 없어요.')).toBeNull();
});

it('keeps server count adjacent to the view icon and applies status and sorting before requesting another page', async () => {
    waitingService.getStores.mockResolvedValue(page('웨이팅 가게', 41));
    show('/waiting?view=list&page=2&utm_source=guide');
    await screen.findByText('웨이팅 가게');
    const toolbar = screen.getByLabelText('웨이팅 가게 보기');
    expect(toolbar.querySelector('.reserve-store-view-toggle').nextElementSibling).toHaveTextContent('41개 가게');
    const controls = toolbar.querySelector('.reserve-explore-filter-controls');
    expect(within(controls).getByRole('button', { name: '지역 필터, 전체 지역' })).toBeInTheDocument();
    fireEvent.click(within(controls).getByRole('button', { name: '웨이팅 가게 필터' }));
    fireEvent.click(await screen.findByRole('radio', { name: '접수 중지' }));
    fireEvent.click(screen.getByRole('radio', { name: '리뷰순' }));
    expect(waitingService.getStores).toHaveBeenCalledTimes(1);
    expect(currentParams().get('page')).toBe('2');
    fireEvent.click(screen.getByRole('button', { name: '적용' }));
    await waitFor(() => expect(waitingService.getStores).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'PAUSED', sort: 'reviewCount', page: 0 }), expect.any(AbortSignal)));
    expect(waitingService.getStores).toHaveBeenCalledTimes(2);
    expect(currentParams().get('view')).toBe('list'); expect(currentParams().get('utm_source')).toBe('guide');
    expect(currentParams().get('page')).toBe('1');
});

it('접수 중과 리뷰순을 각각 다시 누르면 전체 상태와 추천순을 함께 적용해요', async () => {
    waitingService.getStores.mockResolvedValue(page('웨이팅 가게', 41));
    show('/waiting?view=list&status=OPEN&sort=reviewCount&page=2');
    await screen.findByText('웨이팅 가게');
    const tool = screen.getByRole('button', { name: '웨이팅 가게 필터' });
    fireEvent.click(tool);
    fireEvent.click(await screen.findByRole('radio', { name: '접수 중' }));
    expect(screen.getByRole('radio', { name: '전체 상태' })).toBeChecked();
    expect(screen.getByRole('radio', { name: '리뷰순' })).toBeChecked();
    fireEvent.click(screen.getByRole('radio', { name: '리뷰순' }));
    expect(screen.getByRole('radio', { name: '추천순' })).toBeChecked();
    expect(screen.getByRole('radio', { name: '전체 상태' })).toBeChecked();
    expect(Object.fromEntries(currentParams())).toMatchObject({ status: 'OPEN', sort: 'reviewCount', page: '2' });
    expect(waitingService.getStores).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: '적용' }));
    await waitFor(() => expect(waitingService.getStores).toHaveBeenLastCalledWith(
        expect.objectContaining({ status: 'ALL', sort: 'recommended', page: 0 }), expect.any(AbortSignal)));
    expect(waitingService.getStores).toHaveBeenCalledTimes(2);
    expect(Object.fromEntries(currentParams())).toMatchObject({ status: 'all', sort: 'recommended', page: '1', view: 'list' });
    expect(tool).not.toHaveClass('is-active');
});

it('기존 웨이팅 가게를 정렬 응답까지 유지해요', async () => {
    const request = deferred();
    waitingService.getStores.mockResolvedValueOnce(page('이전 순서 가게')).mockReturnValue(request.promise);
    show('/waiting?view=list');
    await screen.findByText('이전 순서 가게');
    const sort = screen.getByRole('button', { name: '웨이팅 가게 필터' });
    sort.focus();
    fireEvent.click(sort);
    fireEvent.click(await screen.findByRole('radio', { name: '리뷰순' }));
    const dialog = screen.getByRole('dialog', { name: '필터' });
    fireEvent.click(screen.getByRole('button', { name: '적용' }));
    await waitFor(() => expect(sort).toHaveAttribute('aria-busy', 'true'));
    await finishModalClose(dialog);
    await waitFor(() => expect(sort).toHaveFocus());
    expect(screen.getByText('이전 순서 가게')).toBeInTheDocument();
    expect(screen.queryByRole('status', { name: '웨이팅 가게를 불러오는 중' })).toBeNull();
    await act(async () => request.resolve({ content: [{ id: 2, name: '새 순서 가게' }], page: { totalElements: 1 } }));
    expect(await screen.findByText('새 순서 가게')).toBeInTheDocument();
    expect(sort).not.toHaveAttribute('aria-busy');
});

it('restores the selected region on a same-tab revisit and sends it to the waiting query', async () => {
    waitingService.getStores.mockResolvedValue(page('안산 가게'));
    show(); await screen.findByText('안산 가게');
    fireEvent.click(screen.getByRole('button', { name: '지역 필터, 전체 지역' }));
    fireEvent.click(screen.getByRole('button', { name: '안산시 적용' }));
    await waitFor(() => expect(waitingService.getStores).toHaveBeenLastCalledWith(expect.objectContaining({ region: '경기 안산시' }), expect.any(AbortSignal)));
    fireEvent.click(screen.getByRole('button', { name: '탭 이동' }));
    await screen.findByText('다른 탭');
    fireEvent.click(screen.getByRole('button', { name: '탭 이동' }));
    await screen.findByText('안산 가게');
    expect(screen.getByRole('button', { name: /지역 필터,.*안산/ })).toBeInTheDocument();
    expect(waitingService.getStores).toHaveBeenLastCalledWith(expect.objectContaining({ region: '경기 안산시' }), expect.any(AbortSignal));
});

it('retains the focused search field during a new query without normalizing its page from placeholder totals', async () => {
    const request = deferred();
    waitingService.getStores.mockResolvedValueOnce(page('이전 가게', 1)).mockReturnValue(request.promise);
    show(); await screen.findByText('이전 가게');
    const input = screen.getByPlaceholderText('웨이팅 가게 검색'); input.focus();
    fireEvent.change(input, { target: { value: '새 가게' } });
    expect(screen.getByText('이전 가게')).toBeInTheDocument();
    expect(waitingService.getStores).toHaveBeenCalledTimes(1);
    fireEvent.submit(input.form);
    expect(screen.getByRole('status', { name: '웨이팅 가게를 불러오는 중' })).toBeInTheDocument();
    expect(screen.queryByText('이전 가게')).toBeNull();
    await waitFor(() => expect(waitingService.getStores).toHaveBeenLastCalledWith(expect.objectContaining({ keyword: '새 가게', page: 0 }), expect.any(AbortSignal)));
    expect(screen.getByPlaceholderText('웨이팅 가게 검색')).toBe(input); expect(input).toHaveFocus(); expect(input).toBeEnabled();
    await act(async () => request.resolve(page('새 가게', 1)));
    expect(await screen.findByText('새 가게')).toBeInTheDocument();
});

it('reuses cached search results immediately and preserves rows during background refresh', async () => {
    waitingService.getStores.mockResolvedValue(page('초기 가게'));
    const { client } = show('/waiting', { gcTime: 60_000 }); await screen.findByText('초기 가게');
    client.setQueryData(['waiting-stores', '기억한 검색', '', 'ALL', 'recommended', 0], page('캐시 가게'));
    const input = screen.getByPlaceholderText('웨이팅 가게 검색');
    fireEvent.change(input, { target: { value: '기억한 검색' } });
    expect(screen.getByText('초기 가게')).toBeInTheDocument();
    fireEvent.submit(input.form);
    expect(screen.getByText('캐시 가게')).toBeInTheDocument();
    expect(screen.queryByRole('status', { name: '웨이팅 가게를 불러오는 중' })).toBeNull();
    await waitFor(() => expect(client.getQueryCache().find({ queryKey: ['waiting-stores', '기억한 검색', '', 'ALL', 'recommended', 0] }).isActive()).toBe(true));
    const refresh = deferred(); waitingService.getStores.mockReturnValue(refresh.promise);
    await act(async () => { void client.refetchQueries({ queryKey: ['waiting-stores', '기억한 검색'], type: 'active' }); });
    expect(screen.getByText('캐시 가게')).toBeInTheDocument();
    expect(screen.queryByRole('status', { name: '웨이팅 가게를 불러오는 중' })).toBeNull();
    await act(async () => refresh.resolve(page('갱신 가게')));
    expect(await screen.findByText('갱신 가게')).toBeInTheDocument();
    fireEvent.change(input, { target: { value: '' } });
    fireEvent.submit(input.form);
    expect(screen.getByText('초기 가게')).toBeInTheDocument();
    expect(screen.queryByRole('status', { name: '웨이팅 가게를 불러오는 중' })).toBeNull();
    client.clear();
});
