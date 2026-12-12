import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import PlanManagement from './PlanManagement';
import memberService from '../../services/memberService';
import useAuthStore from '../../store/useAuthStore';
import { memberKeys } from '../../hooks/queryKeys';
import useMemberPlan from '../../hooks/useMemberPlan';

afterEach(() => vi.restoreAllMocks());

const plan = { business: true, pro: true, storeLimit: 20, registeredStores: 1, publicBadgesVisible: true };

function MemberPlanFixture() {
    const query = useMemberPlan();
    return <PlanManagement query={query} />;
}

function showMemberPlan() {
    useAuthStore.getState().login({ id: 7, role: 'USER' });
    const client = new QueryClient();
    return render(<MemoryRouter><QueryClientProvider client={client}><MemberPlanFixture /></QueryClientProvider></MemoryRouter>);
}

it('일반 회원에게 서버가 알려 준 무료 플랜을 표시하고 가게 한도와 배지 설정은 노출하지 않아요', async () => {
    const load = vi.spyOn(memberService, 'getPlan').mockResolvedValue({ business: false, pro: false, storeLimit: 0 });
    showMemberPlan();
    expect(await screen.findByText('무료')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '플랜 보기' })).toBeEnabled();
    expect(screen.queryByText(/가게 .*곳 등록/)).toBeNull();
    expect(screen.queryByRole('switch', { name: '배지 공개' })).toBeNull();
    expect(load).toHaveBeenCalledOnce();
});

it('요금제 관리가 꺼져 있어도 카드에 상태를 표시하고 이용 자격을 추정하지 않아요', async () => {
    const load = vi.spyOn(memberService, 'getPlan').mockRejectedValue({ status: 404 });
    showMemberPlan();
    expect(await screen.findByText('현재 요금제 관리를 이용할 수 없어요.')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: '요금제 관리' })).toBeInTheDocument();
    expect(screen.queryByText('무료')).toBeNull();
    expect(screen.queryByRole('button', { name: '플랜 보기' })).toBeNull();
    expect(load).toHaveBeenCalledOnce();
});

it('조회에 실패하면 수동 새로고침으로 복구하고 연속 클릭을 막아요', async () => {
    const load = vi.spyOn(memberService, 'getPlan').mockRejectedValueOnce({ status: 503 })
        .mockResolvedValueOnce({ business: false, pro: true, storeLimit: 0 });
    showMemberPlan();
    expect(await screen.findByText('요금제를 불러오지 못했어요.')).toBeInTheDocument();
    expect(screen.queryByText('현재 요금제 관리를 이용할 수 없어요.')).toBeNull();
    const refresh = screen.getByRole('button', { name: '요금제 새로고침' });
    fireEvent.click(refresh);
    fireEvent.click(refresh);
    expect(await screen.findByText('프로')).toBeInTheDocument();
    expect(load).toHaveBeenCalledTimes(2);
});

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
