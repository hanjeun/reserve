import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { App as AntApp } from 'antd';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import CustomersTab from './CustomersTab';
import reservationService from '../../services/reservationService';
import useAuthStore from '../../store/useAuthStore';

vi.mock('../../hooks', async importOriginal => ({ ...await importOriginal(),
    useMyStores: () => ({ stores: [{ id: 21, name: '고객 확인 가게' }], loading: false, refetch: vi.fn() }),
}));
vi.mock('../../services/reservationService', () => ({ default: { getBusinessCustomers: vi.fn() } }));

const initialSession = useAuthStore.getState();
afterEach(() => useAuthStore.setState(initialSession));

it('shows a successful customer page and uses the server total', async () => {
    useAuthStore.setState({ user: { id: 7 }, sessionRevision: 1, isLoggedIn: true });
    reservationService.getBusinessCustomers.mockResolvedValue({ content: [{ storeId: 21, storeName: '고객 확인 가게',
        memberId: 13, name: '테스트 고객', reservations: 3, customerCanceled: 1, reviewCount: 2, averageRating: 3.5 }],
    page: { totalElements: 21, totalPages: 2 } });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<MemoryRouter><QueryClientProvider client={client}><AntApp><CustomersTab /></AntApp></QueryClientProvider></MemoryRouter>);
    const row = await screen.findByRole('row', { name: /테스트 고객/ });
    expect(within(row).getByText('3.5점')).toBeInTheDocument();
    expect(screen.getByText('21건')).toBeInTheDocument();
    const intro = screen.getByText(/이 목록의 예약 수/).closest('.reserve-customer-management-intro');
    expect(within(intro).getByRole('button', { name: '내 신고' })).toBeEnabled();
    expect(screen.queryByText('고객 내역을 불러오지 못했어요.')).not.toBeInTheDocument();
});

it('가게 필터를 적용해도 비공개 고객 검색어를 유지하고 주소에 넣지 않아요', async () => {
    useAuthStore.setState({ user: { id: 7 }, sessionRevision: 1, isLoggedIn: true });
    const customers = reservationService.getBusinessCustomers.mockReset().mockResolvedValue({
        content: [], page: { totalElements: 0, totalPages: 0 },
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    function Location() {
        const { search } = useLocation();
        return <output aria-label="고객 목록 주소">{search}</output>;
    }
    render(<MemoryRouter initialEntries={['/business?tab=customers']}><QueryClientProvider client={client}>
        <AntApp><CustomersTab /><Location /></AntApp>
    </QueryClientProvider></MemoryRouter>);
    const search = await screen.findByRole('searchbox', { name: '고객 이름, 회원 번호 검색' });
    fireEvent.change(search, { target: { value: '합성검색' } });
    fireEvent.submit(search.closest('form'));
    await waitFor(() => expect(customers).toHaveBeenLastCalledWith(
        expect.objectContaining({ storeId: undefined, search: '합성검색' }), expect.any(AbortSignal),
    ));
    const filter = screen.getByRole('button', { name: '고객 관리 필터' });
    fireEvent.click(filter);
    fireEvent.click(await screen.findByRole('radio', { name: '고객 확인 가게' }));
    expect(customers).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole('button', { name: '적용' }));
    await waitFor(() => expect(customers).toHaveBeenLastCalledWith(
        expect.objectContaining({ storeId: 21, search: '합성검색', page: 0 }), expect.any(AbortSignal),
    ));
    expect(customers).toHaveBeenCalledTimes(3);
    expect(screen.getByRole('button', { name: '고객 관리 필터' })).toBe(filter);
    expect(search).toHaveValue('합성검색');
    const params = new URLSearchParams(screen.getByRole('status', { name: '고객 목록 주소' }).textContent);
    expect(params.get('customerStore')).toBe('21');
    expect(params.has('customerSearch')).toBe(false);
});
