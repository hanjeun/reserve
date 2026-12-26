import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { App as AntApp } from 'antd';
import { expect, it, vi } from 'vitest';
import api from '../../api/axios';
import AdPaymentOperations from './AdPaymentOperations';

vi.mock('../../api/axios', () => ({ default: {
    get: vi.fn().mockResolvedValue({ content: [], page: { totalElements: 0 } }), post: vi.fn(),
} }));

it('광고 결제 전체 이력을 다시 누르면 확인 필요 목록만 조회해요', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    render(<QueryClientProvider client={client}><AntApp><AdPaymentOperations /></AntApp></QueryClientProvider>);
    const open = screen.getByRole('radio', { name: '확인 필요' });
    const all = screen.getByRole('radio', { name: '전체 이력' });
    expect(open).toBeChecked();
    await waitFor(() => expect(client.isFetching()).toBe(0));
    fireEvent.click(all);
    expect(all).toBeChecked();
    await waitFor(() => expect(client.isFetching()).toBe(0));
    fireEvent.click(all);
    expect(open).toBeChecked();
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(3));
    expect(api.get.mock.calls.map(([, { params }]) => params.openOnly)).toEqual([true, false, true]);
    expect(api.post).not.toHaveBeenCalled();
});
