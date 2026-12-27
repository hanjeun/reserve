import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import storeService from '../../services/storeService';
import StatisticsTab from './StatisticsTab';

vi.mock('../../hooks/useMyStores', () => ({
    default: () => ({ stores: [{ id: 4, name: '첫 가게' }, { id: 7, name: '둘째 가게' }], loading: false }),
}));
vi.mock('../../services/storeService', () => ({ default: { getStatistics: vi.fn().mockResolvedValue({}) } }));

it('사업자 통계 기간을 다시 누르면 같은 가게의 기본 30일만 한 번 조회해요', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    render(<MemoryRouter initialEntries={['/business?tab=analytics&statisticsStore=7&statisticsRange=7d']}>
        <QueryClientProvider client={client}><StatisticsTab showCsvActions={false} /></QueryClientProvider>
    </MemoryRouter>);
    const week = await screen.findByRole('radio', { name: '7일' });
    expect(week).toBeChecked();
    expect(storeService.getStatistics).toHaveBeenCalledExactlyOnceWith(7, '7d');
    fireEvent.click(week);
    await waitFor(() => expect(screen.getByRole('radio', { name: '30일' })).toBeChecked());
    expect(storeService.getStatistics).toHaveBeenLastCalledWith(7, '30d');
    expect(storeService.getStatistics).toHaveBeenCalledTimes(2);
});
