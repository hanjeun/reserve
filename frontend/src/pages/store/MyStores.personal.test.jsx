import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import useAuthStore from '../../store/useAuthStore';
import { isWorkspacePath } from '../../components/layout/workspaceMenu';
import RoutePageSkeleton from '../../components/layout/RouteSkeletonPages';
import { sortedSpaceSlots } from '../../components/store/spaceColumns';
import Header from '../../components/layout/Header';
import WorkspaceMenuProvider from '../../components/layout/WorkspaceMenuProvider';
import MyStores from './MyStores';

const { loadSlots, owned } = vi.hoisted(() => ({ loadSlots: vi.fn(), owned: vi.fn() }));
vi.mock('../../components/layout/HeaderAccountMenu', () => ({ default: () => null }));
vi.mock('../../hooks', async original => ({ ...await original(), useMyStores: owned }));
vi.mock('../../services/reservationService', () => ({ default: { getPersonalSpace: loadSlots } }));

const space = { id: 77, ownerId: 12, name: '연습실', personalRegistration: true, bookingType: 'SLOT' };
const slots = [
    { time: '09:00', reservationCount: 2, guestCount: 3, remainingCapacity: 5, available: true },
    { time: '10:00', reservationCount: 1, guestCount: 4, remainingCapacity: 0, available: false },
    { time: '11:00', reservationCount: 0, guestCount: 0, remainingCapacity: null, available: true },
];
const path = '/my-stores?tab=reservations&date=2026-12-12&sort=recent';
const initialAuth = useAuthStore.getState();
let client;

function Destination() {
    const location = useLocation();
    return <output>{location.pathname + (location.state?.spaceSchedule ? '?schedule' : '')}</output>;
}
function mount(entry = path, children = <MyStores />) {
    return render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[entry]}>
        <Routes>
            <Route path="/my-stores" element={children} />
            <Route path="/store/*" element={<Destination />} />
        </Routes>
    </MemoryRouter></QueryClientProvider>);
}

beforeEach(() => {
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    useAuthStore.setState({ user: { id: 12, role: 'USER' }, isLoggedIn: true, sessionRevision: 5 });
    owned.mockReturnValue({ stores: [space], loading: false });
    loadSlots.mockReset().mockResolvedValue(slots);
});
afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    client.clear();
    useAuthStore.setState(initialAuth);
});

it('내 공간의 경로 골격과 데이터 골격이 같은 메뉴와 등록 한도를 사용해요', () => {
    expect(isWorkspacePath('/my-stores', 'USER')).toBe(true);
    expect(isWorkspacePath('/my-stores', 'BUSINESS')).toBe(false);
    const route = mount('/my-stores', <RoutePageSkeleton kind="cards" pathname="/my-stores" />);
    const skeleton = screen.getByLabelText('내 공간을 불러오는 중').parentElement;
    const count = skeleton.querySelectorAll('.reserve-skeleton-block').length;
    expect(count).toBeGreaterThan(0);
    expect(screen.getByText('예약 현황')).toBeInTheDocument();
    route.unmount();
    owned.mockReturnValue({ stores: [], loading: true });
    mount('/my-stores');
    expect(screen.getByLabelText('내 공간을 불러오는 중').parentElement.querySelectorAll('.reserve-skeleton-block')).toHaveLength(count);
    expect(loadSlots).not.toHaveBeenCalled();
});

it('등록 전에는 공통 아이콘 버튼으로 등록 화면을 열고 조회를 보내지 않아요', () => {
    owned.mockReturnValue({ stores: [], loading: false });
    mount('/my-stores');
    const button = screen.getByRole('button', { name: '무료 공간 등록' });
    expect(button).toHaveClass('reserve-btn--primary', 'reserve-btn--icon-label');
    expect(button.style.paddingInline || button.style.paddingLeft).toBe('20px');
    fireEvent.click(button);
    expect(screen.getByText('/store/register')).toBeInTheDocument();
    expect(loadSlots).not.toHaveBeenCalled();
});

it('예약 현황은 집계만 표시하고 공간 관리에서 수정 화면으로 이동해요', async () => {
    mount();
    const table = within(await screen.findByRole('table', {}, { timeout: 6000 }));
    expect(loadSlots).toHaveBeenCalledWith(77, '2026-12-12', expect.any(AbortSignal));
    expect(table.getAllByRole('columnheader').map(cell => cell.textContent)).toEqual(['시간', '예약', '인원', '잔여석']);
    expect(table.getByText('5석')).toBeInTheDocument();
    expect(table.getByText('마감')).toBeInTheDocument();
    expect(table.getByText('제한 없음')).toBeInTheDocument();
    const panel = screen.getByRole('region', { name: '예약 현황' });
    expect(panel).toHaveTextContent('예약 건수3건');
    expect(panel).toHaveTextContent('예약 인원7명');
    expect(screen.queryByText(/예약자|연락처|예약 취소|승인|웨이팅|광고/)).toBeNull();
    expect(screen.queryByRole('button', { name: '일정 수정' })).toBeNull();
    fireEvent.click(screen.getByRole('link', { name: '공간 관리' }));
    fireEvent.click(await screen.findByRole('button', { name: '연습실 수정' }));
    expect(screen.getByText('/store/77/edit')).toBeInTheDocument();
});

it('예약 현황 필터를 적용하면 날짜와 새로고침을 유지하고 같은 시간대만 다시 정렬해요', async () => {
    mount();
    const table = within(await screen.findByRole('table', {}, { timeout: 6000 }));
    const times = () => table.getAllByText(/^\d{2}:\d{2}$/).map(cell => cell.textContent);
    const date = screen.getByRole('button', { name: '예약 날짜 2026.12.12' });
    const refresh = screen.getByRole('button', { name: '예약 현황 새로고침' });
    fireEvent.click(screen.getByRole('button', { name: '예약 현황 필터' }));
    const sort = within(await screen.findByRole('radiogroup', { name: '예약 현황 정렬' }));
    expect(sort.getAllByRole('radio')).toHaveLength(5);
    expect(sort.getByRole('radio', { name: '시간순' })).toBeChecked();
    fireEvent.click(sort.getByRole('radio', { name: '인원 많은 순' }));
    expect(times()).toEqual(['09:00', '10:00', '11:00']);
    fireEvent.click(screen.getByRole('button', { name: '적용' }));
    await waitFor(() => expect(times()).toEqual(['10:00', '09:00', '11:00']));
    expect(screen.getByRole('button', { name: '예약 날짜 2026.12.12' })).toBe(date);
    expect(screen.getByRole('button', { name: '예약 현황 새로고침' })).toBe(refresh);
    expect(loadSlots).toHaveBeenCalledTimes(1);
});

it('날짜를 바꾸면 이전 날짜 수치를 감추고 탭을 오가도 날짜와 필터를 유지해요', async () => {
    let finish;
    loadSlots.mockResolvedValueOnce(slots).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    mount();
    await screen.findByText('5석');
    fireEvent.click(screen.getByRole('button', { name: '예약 날짜 2026.12.12' }));
    const dialog = within(await screen.findByRole('dialog'));
    fireEvent.click(dialog.getByRole('button', { name: /^12월 13일/ }));
    await waitFor(() => expect(loadSlots).toHaveBeenLastCalledWith(77, '2026-12-13', expect.any(AbortSignal)));
    expect(screen.queryByText('5석')).toBeNull();
    expect(screen.getByLabelText('예약 현황을 불러오는 중')).toBeInTheDocument();
    await act(async () => finish([]));
    await screen.findByText('선택한 날짜에 예약 시간대가 없어요.');
    fireEvent.click(await screen.findByRole('link', { name: '공간 관리' }));
    expect(await screen.findByRole('button', { name: '연습실 수정' })).toBeInTheDocument();
    const link = screen.getByRole('link', { name: '예약 현황' });
    expect(link.search).toContain('date=2026-12-13');
    expect(link.search).toContain('sort=recent');
    fireEvent.click(link);
    await screen.findByText('선택한 날짜에 예약 시간대가 없어요.');
    expect(loadSlots).toHaveBeenCalledTimes(2);
});

it('본인 공간이 없거나 다른 회원으로 바뀌면 이전 집계가 남지 않아요', async () => {
    owned.mockReturnValue({ stores: [{ ...space, personalRegistration: false }, { ...space, ownerId: 22 }], loading: false });
    mount();
    expect(screen.getByText('예약을 받을 무료 공간이 없어요.')).toBeInTheDocument();
    expect(loadSlots).not.toHaveBeenCalled();
    act(() => useAuthStore.setState({ user: { id: 22, role: 'USER' }, sessionRevision: 6 }));
    await screen.findByText('5석');
    act(() => useAuthStore.setState({ user: { id: 33, role: 'USER' }, sessionRevision: 7 }));
    expect(screen.queryByText('5석')).toBeNull();
    expect(loadSlots).toHaveBeenCalledTimes(1);
});

it('새로고침에서 권한을 잃으면 이전 집계를 숨기고 자동 반복하지 않아요', async () => {
    loadSlots.mockResolvedValueOnce(slots).mockRejectedValueOnce(Object.assign(new Error('denied'), { status: 403 }));
    mount();
    await screen.findByText('5석');
    fireEvent.click(screen.getByRole('button', { name: '예약 현황 새로고침' }));
    await waitFor(() => expect(screen.queryByText('5석')).toBeNull());
    expect(screen.queryByText('예약 건수')).toBeNull();
    expect(loadSlots).toHaveBeenCalledTimes(2);
});

it('모바일 헤더의 내 공간 메뉴에서 예약 현황을 열면 메뉴가 닫혀요', async () => {
    const width = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 440 });
    try {
        vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
        mount('/my-stores?date=2026-12-12', <WorkspaceMenuProvider><Header /><MyStores /></WorkspaceMenuProvider>);
        fireEvent.click(screen.getByRole('button', { name: '내 공간 메뉴 열기' }));
        const drawer = within(await screen.findByRole('dialog'));
        expect(drawer.getAllByRole('link').map(link => link.textContent)).toEqual(['공간 관리', '예약 현황']);
        fireEvent.click(drawer.getByRole('link', { name: '예약 현황' }));
        await screen.findByText('5석');
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(screen.getByRole('button', { name: '내 공간 메뉴 열기' })).toHaveAttribute('aria-expanded', 'false');
        expect(loadSlots).toHaveBeenCalledTimes(1);
    } finally {
        Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
    }
});

it('예약 건수와 인원은 많은 순으로, 잔여석은 제한 없음부터 마감까지 정렬하고 원본을 유지해요', () => {
    const times = key => sortedSpaceSlots(slots, key).map(slot => slot.time);
    expect(times('guests')).toEqual(['10:00', '09:00', '11:00']);
    expect(times('seats')).toEqual(['11:00', '09:00', '10:00']);
    expect(times('late')).toEqual(['11:00', '10:00', '09:00']);
    expect(times('bookings')).toEqual(['09:00', '10:00', '11:00']);
    expect(slots.map(slot => slot.time)).toEqual(['09:00', '10:00', '11:00']);
});
