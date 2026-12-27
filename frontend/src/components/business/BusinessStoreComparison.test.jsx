import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import useAuthStore from '../../store/useAuthStore';
import BusinessStoreComparison from './BusinessStoreComparison';

const { read, download } = vi.hoisted(() => ({ read: vi.fn(), download: vi.fn() }));
vi.mock('../../services/storeService', () => ({ default: { getMyStoreComparison: read } }));
vi.mock('../../utils/csv', () => ({ downloadCsv: download }));

const initialAuth = useAuthStore.getState();
afterEach(() => {
    useAuthStore.setState(initialAuth);
    vi.clearAllMocks();
});

function showComparison(user, pro) {
    useAuthStore.setState({ user, sessionRevision: 2 });
    const client = new QueryClient();
    return render(<QueryClientProvider client={client}>
        <BusinessStoreComparison range="7d" plan={{ business: true, pro, storeLimit: 5, proStoreLimit: 10 }} />
    </QueryClientProvider>);
}

it('keeps comparison requests disabled until a member and a pro plan are both available', () => {
    showComparison(null, true).unmount();
    showComparison({ id: 7 }, false);
    expect(screen.getByRole('button', { name: '플랜 보기' })).toBeInTheDocument();
    expect(screen.queryByRole('table')).toBeNull();
    expect(read).not.toHaveBeenCalled();
});

it('loads the selected range once and limits CSV columns to the visible comparison', async () => {
    const rows = [{ storePublicId: 'store-1', storeName: '첫 지점', reservations: 5, completed: 3 }];
    read.mockResolvedValue(rows);
    showComparison({ id: 7 }, true);
    expect(await screen.findByRole('rowheader', { name: '첫 지점' })).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: '3' })).toBeInTheDocument();
    expect(read).toHaveBeenCalledExactlyOnceWith('7d', expect.any(AbortSignal));
    fireEvent.click(screen.getByRole('button', { name: '가게 비교 CSV 다운로드' }));
    expect(download).toHaveBeenCalledWith('reserve-store-comparison-7d.csv',
        [{ key: 'storeName', label: '가게' }, { key: 'reservations', label: '예약' }, { key: 'completed', label: '완료' }],
        rows);
});
