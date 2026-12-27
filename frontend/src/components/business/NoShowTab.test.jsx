import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import NoShowTab from './NoShowTab';
import NoShowTabSkeleton from '../reservation/NoShowTabSkeleton';
import ListSearchField from '../common/ListSearchField';

const fixture = vi.hoisted(() => ({ read: vi.fn(), noShow: vi.fn(), complete: vi.fn(), refetch: vi.fn(), undo: vi.fn(), pages: 1 }));
vi.mock('../../hooks/useMyStores', () => ({ default: () => ({ stores: [{ id: 7, name: '합성 가게' }], loading: false }) }));
vi.mock('../../hooks/useManageReservations', () => ({ default: params => {
    fixture.read(params);
    return { reservations: [{ id: 9 }], total: fixture.pages * 15, totalPages: fixture.pages, hasData: true, loading: false, refetching: false,
        noShow: fixture.noShow, complete: fixture.complete, refetch: fixture.refetch, undoNoShow: fixture.undo };
} }));
vi.mock('../reservation/ReservationCard', () => ({ default: ({ reservation, onNoShow, onComplete, onUndoNoShow, view }) => <div>
    <span>예약 {reservation.id}</span><button onClick={() => onNoShow(reservation.id)}>노쇼 확인</button>
    <button onClick={() => onComplete(reservation.id)}>방문 완료</button>
    <button onClick={() => onUndoNoShow(reservation.id)}>노쇼 되돌리기</button><span>{view}</span>
</div> }));
vi.mock('./NoShowMembers', () => ({ default: () => <p>노쇼 인원 표</p> }));
vi.mock('../common', () => ({
    DataState: ({ title }) => <div>{title}</div>, ReservationCardSkeleton: () => <div>불러오는 중</div>,
    FilterToolbar: ({ search }) => <ListSearchField {...search} />,
    SegmentedControl: ({ options, onChange }) => options.map(option => <button key={option.value} onClick={() => onChange(option.value)}>{option.label}</button>),
}));

beforeEach(() => { vi.clearAllMocks(); fixture.pages = 1; });

it.each([
    ['', '노쇼 예약', 'row', 3],
    ['noShowView=cards', '노쇼 예약', 'card', 3],
    ['noShowSection=members&noShowView=cards', '노쇼 인원', null, 2],
])('노쇼 진입 골격은 선택한 구역에 맞는 보기와 필터 도구를 표시해요 (%s)', (search, section, kind, tools) => {
    const { container } = render(<NoShowTabSkeleton params={new URLSearchParams(search)} />);
    expect(container.querySelector('.reserve-segmented-btn--active')).toHaveTextContent(section);
    expect(container.querySelectorAll('.reserve-icon-tool--skeleton')).toHaveLength(tools);
    expect(container.querySelectorAll('.reserve-reservation-card-skeleton')).toHaveLength(kind === 'card' ? 5 : 0);
    expect(container.querySelectorAll('.reserve-reservation-row-skeleton')).toHaveLength(kind === 'row' ? 5 : 0);
    expect(screen.queryByRole('button')).toBeNull();
});

it('검색 확정에서 이전 페이지를 조회하지 않아요', async () => {
    fixture.pages = 3;
    render(<MemoryRouter initialEntries={['/business?tab=no-show&noShowPage=3&noShowStore=7&noShowStatus=NO_SHOW']}><NoShowTab /></MemoryRouter>);
    await waitFor(() => expect(fixture.read.mock.lastCall[0].page).toBe(2));
    fixture.read.mockClear();
    const input = screen.getByPlaceholderText('가게명, 예약자로 검색');
    fireEvent.change(input, { target: { value: '합성 검색' } });
    expect(fixture.read).not.toHaveBeenCalled();
    fireEvent.submit(input.closest('form'));
    await waitFor(() => expect(fixture.read.mock.lastCall[0]).toMatchObject({ page: 0, search: '합성 검색', storeId: 7, status: 'NO_SHOW' }));
    const applied = fixture.read.mock.calls.map(([query]) => query).filter(query => query.search === '합성 검색');
    expect(applied.map(query => query.page)).not.toContain(2);
    expect(fixture.noShow).not.toHaveBeenCalled(); expect(fixture.complete).not.toHaveBeenCalled();
});

it('허용한 노쇼 상태만 조회하고 조회만으로 확정이나 완료를 실행하지 않아요', async () => {
    render(<MemoryRouter initialEntries={['/business?tab=no-show&noShowStatus=CONFIRMED&noShowStore=7']}><NoShowTab /></MemoryRouter>);
    await waitFor(() => expect(fixture.read).toHaveBeenCalledWith(expect.objectContaining({ status: 'UNCONFIRMED', storeId: 7 })));
    expect(fixture.noShow).not.toHaveBeenCalled();
    expect(fixture.complete).not.toHaveBeenCalled();
    const transition = vi.fn(() => ({ cancel: vi.fn() }));
    screen.getByText('예약 9').closest('.reserve-list-view-motion').animate = transition;
    fireEvent.click(screen.getByRole('button', { name: '노쇼 예약 목록 필터' }));
    expect(await screen.findByRole('radiogroup', { name: '노쇼 확인 상태' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: '확인 필요' })).toBeChecked();
    expect(screen.queryByRole('radio', { name: '예약 확정' })).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: '확정된 노쇼' }));
    fireEvent.click(screen.getByRole('radio', { name: '전체 가게' }));
    fireEvent.click(screen.getByRole('radio', { name: '방문 일시순' }));
    expect(fixture.read.mock.lastCall[0]).toMatchObject({ status: 'UNCONFIRMED', storeId: 7, sort: 'recent' });
    expect(transition).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '적용' }));
    await waitFor(() => expect(fixture.read.mock.lastCall[0]).toMatchObject({ status: 'NO_SHOW', page: 0, storeId: undefined, sort: 'visit' }));
    expect(transition).toHaveBeenCalledOnce();
    expect(fixture.noShow).not.toHaveBeenCalled();
});

it('노쇼 화면에서도 기존 예약 실행 콜백에 같은 예약 번호만 전달해요', () => {
    render(<MemoryRouter initialEntries={['/business?tab=no-show']}><NoShowTab /></MemoryRouter>);
    fireEvent.click(screen.getByRole('button', { name: '노쇼 확인' }));
    expect(fixture.noShow).toHaveBeenCalledExactlyOnceWith(9);
    expect(fixture.complete).not.toHaveBeenCalled();
});

it('확정된 노쇼를 카드 보기에서 되돌리며 인원 탭은 별도로 열려요', async () => {
    render(<MemoryRouter initialEntries={['/business?tab=no-show&noShowStatus=NO_SHOW']}><NoShowTab /></MemoryRouter>);
    fireEvent.click(screen.getByRole('button', { name: '사진형 보기로 전환' }));
    expect(await screen.findByText('cards')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '노쇼 되돌리기' }));
    expect(fixture.undo).toHaveBeenCalledExactlyOnceWith(9);
    fireEvent.click(screen.getByRole('button', { name: '노쇼 인원' }));
    expect(await screen.findByText('노쇼 인원 표')).toBeInTheDocument();
    expect(screen.queryByText('예약 9')).not.toBeInTheDocument();
});
