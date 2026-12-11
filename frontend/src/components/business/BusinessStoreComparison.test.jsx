import { fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import useAuthStore from '../../store/useAuthStore';
import BusinessStoreComparison from './BusinessStoreComparison';

const { read, download } = vi.hoisted(() => ({ read: vi.fn(), download: vi.fn() }));
vi.mock('../../services/storeService', () => ({ default: { getMyStoreComparison: read } }));
vi.mock('../../utils/csv', () => ({ downloadCsv: download }));
function showComparison(pro) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(<QueryClientProvider client={client}>
        <BusinessStoreComparison range="7d" plan={{ business: true, pro, storeLimit: 5, proStoreLimit: 10 }} />
    </QueryClientProvider>);
}

const initialAuth = useAuthStore.getState();

afterEach(() => useAuthStore.setState(initialAuth));

beforeEach(() => {
    useAuthStore.setState({ user: { id: 7 }, sessionRevision: 2 });
    read.mockReset();
    download.mockReset();
});

it('offers the plan information without requesting comparison data for a free business', () => {
    showComparison(false);

    expect(screen.getByRole('button', { name: '플랜 보기' })).toBeInTheDocument();
    expect(screen.queryByRole('table')).toBeNull();
    expect(read).not.toHaveBeenCalled();
});

it('shows the selected range and exports only the comparison fields returned for a pro business', async () => {
    const rows = [{ storePublicId: 'store-1', storeName: '첫 지점', reservations: 5, completed: 3 }];
    read.mockResolvedValue(rows);
    showComparison(true);

    const table = await screen.findByRole('table', { name: '가게별 예약과 완료 건수' });
    expect(within(table).getByRole('rowheader', { name: '첫 지점' })).toBeInTheDocument();
    expect(within(table).getByRole('cell', { name: '3' })).toBeInTheDocument();
    expect(read).toHaveBeenCalledWith('7d', expect.any(AbortSignal));

    fireEvent.click(screen.getByRole('button', { name: '가게 비교 CSV 다운로드' }));
    expect(download).toHaveBeenCalledWith('reserve-store-comparison-7d.csv',
        [{ key: 'storeName', label: '가게' }, { key: 'reservations', label: '예약' }, { key: 'completed', label: '완료' }],
        rows);
});
