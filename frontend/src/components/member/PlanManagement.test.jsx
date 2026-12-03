import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import PlanManagement from './PlanManagement';
import memberService from '../../services/memberService';
import useAuthStore from '../../store/useAuthStore';
import { memberKeys } from '../../hooks/queryKeys';

afterEach(() => vi.restoreAllMocks());

const plan = { business: true, pro: true, storeLimit: 20, registeredStores: 1, publicBadgesVisible: true };

function show(data, returnedPaymentId) {
    useAuthStore.getState().login({ id: 7, role: 'BUSINESS' });
    const client = new QueryClient();
    const view = render(<QueryClientProvider client={client}><PlanManagement query={{ data, refetch: vi.fn() }} returnedPaymentId={returnedPaymentId} /></QueryClientProvider>);
    return { ...view, client };
}

it('lets an eligible member select one public badge and updates their scoped plan cache', async () => {
    const saved = { ...plan, publicBadgePreference: 'PRO' };
    const select = vi.spyOn(memberService, 'setBadgePreference').mockResolvedValue(saved);
    const { client } = show({ ...plan, publicBadgePreference: 'VERIFIED_BUSINESS' });
    expect(screen.getByRole('switch', { name: '배지 공개' })).toBeChecked();
    expect(screen.getByRole('radio', { name: '인증 사업자' })).toBeChecked();
    fireEvent.click(screen.getByRole('radio', { name: '프로' }));
    expect(select).toHaveBeenCalledExactlyOnceWith(7, 'PRO');
    const key = memberKeys.plan(7, useAuthStore.getState().sessionRevision);
    await waitFor(() => expect(client.getQueryData(key)).toBe(saved));
});

it('shows the visibility switch when only one badge is available', () => {
    show({ ...plan, pro: false });
    expect(screen.getByRole('switch', { name: '배지 공개' })).toBeInTheDocument();
    expect(screen.queryByRole('radiogroup', { name: '대표 배지' })).toBeNull();
});
