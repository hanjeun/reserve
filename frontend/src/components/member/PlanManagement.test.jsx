import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import PlanManagement from './PlanManagement';
import memberService from '../../services/memberService';
import useAuthStore from '../../store/useAuthStore';
import { memberKeys } from '../../hooks/queryKeys';
import useMemberPlan from '../../hooks/useMemberPlan';
import * as messages from '../../hooks/useMessage';

vi.mock('../../hooks/usePlanTestPayment', () => ({ default: () => ({}) }));

afterEach(() => vi.restoreAllMocks());

const plan = { business: true, pro: true, storeLimit: 20, registeredStores: 1, publicBadgesVisible: true };

function MemberPlanFixture() {
    const query = useMemberPlan();
    return <PlanManagement query={query} />;
}

function showMemberPlan() {
    useAuthStore.getState().login({ id: 7, role: 'USER' });
    const client = new QueryClient();
    render(<MemoryRouter><QueryClientProvider client={client}><MemberPlanFixture /></QueryClientProvider></MemoryRouter>);
    return client;
}

it.each([
    ['정기결제 해지', 'endTestPlanRenewal', 'NONE', '이용 종료 예정'],
    ['환불 요청', 'requestTestPlanRefund', 'REFUNDED', '모의 환불을 완료했어요'],
    ['환불 요청', 'requestTestPlanRefund', 'REVIEW', '모의 환불 검토를 접수했어요'],
])('%s 요청은 확인한 이용 기간에만 적용하고 서버 결과를 표시해요 (%s, %s)', async (label, method, state, result) => {
    const confirm = vi.fn();
    vi.spyOn(messages, 'default').mockReturnValue({ confirm });
    const billing = { amount: 9900, renew: true, approvedAt: '2026-11-01T10:00:00Z', periodEnd: '2026-12-01T10:00:00Z',
        fullRefundUntil: '2026-11-08T10:00:00Z', fullRefundAvailable: state !== 'REVIEW', refundState: 'NONE' };
    vi.spyOn(memberService, 'getPlan').mockResolvedValue({ ...plan, testBilling: billing });
    const change = vi.spyOn(memberService, method).mockResolvedValue({ ...plan, pro: state !== 'REFUNDED',
        testBilling: { ...billing, renew: false, refundState: state } });
    showMemberPlan();
    const section = await screen.findByRole('region', { name: '모의 구독 관리' });
    expect(section).toHaveTextContent('실제 청구는 없어요.');
    fireEvent.click(within(section).getByRole('button', { name: label }));
    expect(change).not.toHaveBeenCalled();
    await act(async () => { await confirm.mock.calls[0][0].onOk(); });
    expect(change).toHaveBeenCalledExactlyOnceWith(7, billing.periodEnd);
    await waitFor(() => expect(section).toHaveTextContent(result));
    expect(within(section).queryByRole('button', { name: '정기결제 해지' })).toBeNull();
    if (state !== 'NONE') expect(within(section).queryByRole('button', { name: '환불 요청' })).toBeNull();
});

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

it('신청 가능한 요금제 정보가 없는 계정에서도 제목만 남지 않아요', async () => {
    const load = vi.spyOn(memberService, 'getPlan').mockResolvedValue(null);
    showMemberPlan();
    expect(await screen.findByText('현재 요금제 관리를 이용할 수 없어요.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '결제 안내 보기' })).toBeNull();
    expect(load).toHaveBeenCalledOnce();
});

it('기존 정보의 갱신이 실패하면 변경을 차단하고 권한이 사라지면 이전 요금제를 지워요', async () => {
    const load = vi.spyOn(memberService, 'getPlan')
        .mockResolvedValueOnce({ ...plan, business: false, storeLimit: 0 })
        .mockRejectedValueOnce({ status: 503 })
        .mockRejectedValueOnce({ response: { status: 410 } });
    const client = showMemberPlan();
    expect(await screen.findByRole('switch', { name: '배지 공개' })).toBeEnabled();
    const queryKey = memberKeys.plan(7, useAuthStore.getState().sessionRevision);
    await client.invalidateQueries({ queryKey });
    expect(await screen.findByText(/이전 정보를 표시해요/)).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: '배지 공개' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: '요금제 새로고침' }));
    expect(await screen.findByText('현재 요금제 관리를 이용할 수 없어요.')).toBeInTheDocument();
    expect(screen.queryByRole('switch', { name: '배지 공개' })).toBeNull();
    expect(client.getQueryData(queryKey)).toBeNull();
    expect(load).toHaveBeenCalledTimes(3);
});

function PlanFixture({ data, returnedPaymentId, planReturnRef }) {
    const { user, sessionRevision } = useAuthStore.getState();
    const query = useQuery({ queryKey: memberKeys.plan(user.id, sessionRevision), queryFn: async () => data, initialData: data, enabled: false });
    return <PlanManagement query={query} returnedPaymentId={returnedPaymentId} planReturnRef={planReturnRef} />;
}

function show(data, returnedPaymentId, role = 'BUSINESS') {
    useAuthStore.getState().login({ id: 7, role });
    const client = new QueryClient();
    const view = render(<MemoryRouter><QueryClientProvider client={client}>
        <PlanFixture data={data} returnedPaymentId={returnedPaymentId} />
    </QueryClientProvider></MemoryRouter>);
    return { ...view, client };
}

it('lets an eligible member select one public badge and updates their scoped plan cache', async () => {
    const saved = { ...plan, publicBadgePreference: 'PRO' };
    const select = vi.spyOn(memberService, 'setBadgePreference').mockResolvedValue(saved);
    const { client } = show({ ...plan, publicBadgePreference: 'VERIFIED_BUSINESS' });
    expect(screen.getByRole('switch', { name: '배지 공개' })).toBeChecked();
    expect(screen.getByRole('radio', { name: '인증 사업자' })).toBeChecked();
    expect(screen.queryByRole('region', { name: '결제 내역' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: '프로' }));
    expect(select).toHaveBeenCalledExactlyOnceWith(7, 'PRO');
    const key = memberKeys.plan(7, useAuthStore.getState().sessionRevision);
    await waitFor(() => expect(client.getQueryData(key)).toStrictEqual(saved));
});

it('shows the visibility switch when only one badge is available', () => {
    show({ ...plan, pro: false });
    expect(screen.getByRole('switch', { name: '배지 공개' })).toBeInTheDocument();
    expect(screen.queryByRole('radiogroup', { name: '대표 배지' })).toBeNull();
});

it.each(['표시 안 함', '배지 공개'])('%s 선택 시 같은 API를 호출해도 선택한 컨트롤만 처리 중으로 보여요', async action => {
    const request = Promise.withResolvers();
    const update = vi.spyOn(memberService, 'setBadgeVisibility').mockReturnValueOnce(request.promise);
    const current = { ...plan, publicBadgePreference: 'BOTH' };
    show(current, undefined, 'ADMIN');
    const visibility = screen.getByRole('switch', { name: '배지 공개' });
    const hidden = screen.getByRole('radio', { name: '표시 안 함' });
    const fromBadge = action === '표시 안 함';
    fireEvent.click(fromBadge ? hidden : visibility);
    expect(update).toHaveBeenCalledExactlyOnceWith(7, false);
    expect(visibility).toBeDisabled();
    expect(visibility.classList.contains('ant-switch-loading')).toBe(!fromBadge);
    expect(hidden.closest('[aria-busy]')).toHaveAttribute('aria-busy', String(fromBadge));
    await act(async () => request.resolve({ ...current, publicBadgesVisible: false }));
    await waitFor(() => expect(hidden).toBeChecked());
    expect(visibility).not.toBeChecked();
    expect(visibility).toBeEnabled();
});

it('lets a Pro administrator show either badge, both, or neither', async () => {
    const adminPlan = { ...plan, publicBadgePreference: 'BOTH' };
    let saved = adminPlan;
    const select = vi.spyOn(memberService, 'setBadgePreference').mockImplementation(async (_, preference) =>
        (saved = { ...saved, publicBadgePreference: preference, publicBadgesVisible: true }));
    const visibility = vi.spyOn(memberService, 'setBadgeVisibility').mockImplementation(async (_, visible) =>
        (saved = { ...saved, publicBadgesVisible: visible }));
    show(adminPlan, undefined, 'ADMIN');
    const badges = within(screen.getByRole('radiogroup', { name: '대표 배지' }));
    expect(badges.getByRole('radio', { name: '둘 다' })).toBeChecked();

    for (const option of ['관리자', '표시 안 함', '프로', '둘 다']) {
        fireEvent.click(badges.getByRole('radio', { name: option }));
        await waitFor(() => expect(badges.getByRole('radio', { name: option })).toBeChecked());
        expect(screen.getByRole('switch', { name: '배지 공개' })).toHaveAttribute('aria-checked', String(option !== '표시 안 함'));
    }
    expect(visibility).toHaveBeenCalledExactlyOnceWith(7, false);
    expect(select.mock.calls).toEqual([[7, 'ADMINISTRATOR'], [7, 'PRO'], [7, 'BOTH']]);
    expect(screen.getByRole('switch', { name: '배지 공개' })).toBeChecked();
});

const pendingPlan = { ...plan, pro: false, offer: { gatewayTestCheckout: true, pendingTestPaymentId: 'PRO-test-return' } };
const approvedPayment = { merchantUid: 'PRO-test-return', brand: 'KAKAOPAY', amount: 9900, approvedAt: '2026-12-04T04:26:09Z' };

it('verifies a redirect once against the signed-in member’s dispatched order', async () => {
    const saved = { ...plan, offer: { gatewayTestCheckout: true } };
    const verify = vi.spyOn(memberService, 'verifyTestPlanPayment').mockResolvedValue(saved);
    const { client } = show(pendingPlan, 'PRO-test-return');
    const key = memberKeys.plan(7, useAuthStore.getState().sessionRevision);
    await waitFor(() => expect(client.getQueryData(key)).toStrictEqual(saved));
    expect(verify).toHaveBeenCalledExactlyOnceWith(7, 'PRO-test-return');
});

it('keeps one automatic verification across the desktop and mobile cards', async () => {
    const verify = vi.spyOn(memberService, 'verifyTestPlanPayment').mockResolvedValue(pendingPlan);
    useAuthStore.getState().login({ id: 7, role: 'USER' });
    const client = new QueryClient();
    const planReturnRef = { current: null };
    const layout = mode => <MemoryRouter><QueryClientProvider client={client}>
        <PlanFixture key={mode} data={pendingPlan} returnedPaymentId="PRO-test-return" planReturnRef={planReturnRef} />
    </QueryClientProvider></MemoryRouter>;
    const view = render(layout('mobile'));
    await waitFor(() => expect(verify).toHaveBeenCalledTimes(1));
    view.rerender(layout('desktop'));
    expect(verify).toHaveBeenCalledTimes(1);
});

it('opens the completion dialog after the returned order is verified', async () => {
    const saved = { ...plan, offer: { gatewayTestCheckout: true }, testPayment: approvedPayment, proUntil: '2027-01-04T04:26:09Z' };
    const verify = vi.spyOn(memberService, 'verifyTestPlanPayment').mockResolvedValue(saved);
    show(pendingPlan, approvedPayment.merchantUid);

    const details = await screen.findByRole('dialog', { name: '프로 결제 완료' });
    expect(within(details).getByText('카카오페이')).toBeInTheDocument();
    expect(verify).toHaveBeenCalledExactlyOnceWith(7, approvedPayment.merchantUid);
});

it('프로 이용 중이어도 복귀한 주문과 다른 이력으로 승인을 표시하지 않아요', async () => {
    const saved = { ...plan, offer: { gatewayTestCheckout: true }, testPayments: [{ ...approvedPayment, merchantUid: 'PROother' }] };
    vi.spyOn(memberService, 'verifyTestPlanPayment').mockResolvedValue(saved);
    show(pendingPlan, approvedPayment.merchantUid);
    expect(await screen.findByText('테스트 결제 결과를 확인하지 못했어요.')).toBeVisible();
    expect(screen.queryByRole('dialog', { name: '프로 결제 완료' })).toBeNull();
    expect(screen.getByRole('region', { name: '결제 내역' })).toHaveTextContent('카카오페이');
});

it.each([
    [pendingPlan, undefined],
    [pendingPlan, 'another-order'],
    [{ ...plan, offer: { gatewayTestCheckout: true } }, 'PRO-test-return'],
])('skips automatic verification without a matching return and pending order', (data, returnId) => {
    const verify = vi.spyOn(memberService, 'verifyTestPlanPayment');
    show(data, returnId);
    expect(verify).not.toHaveBeenCalled();
});

it('keeps the same order available for a manual retry after an inconclusive return', async () => {
    const closed = { ...pendingPlan, offer: { gatewayTestCheckout: true, testCheckoutAvailable: true } };
    const verify = vi.spyOn(memberService, 'verifyTestPlanPayment').mockRejectedValueOnce(new Error('unavailable')).mockResolvedValueOnce(closed);
    show(pendingPlan, 'PRO-test-return');
    expect(await screen.findByText('테스트 결제 결과를 확인하지 못했어요.')).toBeVisible();
    expect(verify).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: '테스트 결제 상태 새로고침' }));
    expect(await screen.findByText('테스트 주문이 종료됐어요.')).toBeVisible();
    expect(verify.mock.calls).toEqual([[7, 'PRO-test-return'], [7, 'PRO-test-return']]);
});

it('retains the approved Pro payment and retrieves its receipt on request', async () => {
    const receipt = vi.spyOn(memberService, 'getTestPlanReceipt').mockResolvedValue({ receiptUrl: 'https://example.invalid/receipt' });
    show({ ...plan, testPayment: approvedPayment, proUntil: '2027-01-04T04:26:09Z', offer: { gatewayTestCheckout: true } });

    const history = screen.getByRole('region', { name: '결제 내역' });
    expect(within(history).getByText(/9,900원 · 카카오페이 · TEST/)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '예약 결제와 영수증' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '가게 AI 답변' })).not.toBeInTheDocument();
    expect(receipt).not.toHaveBeenCalled();
    fireEvent.click(within(history).getByRole('button', { name: '프로 결제 상세 보기' }));
    const details = await screen.findByRole('dialog', { name: '프로 결제 완료' });
    expect(within(details).getByText('이용 종료일')).toBeInTheDocument();
    expect(receipt).not.toHaveBeenCalled();
    fireEvent.click(within(details).getByRole('button', { name: '영수증 확인' }));
    expect(await within(details).findByRole('link', { name: '영수증 보기' })).toHaveAttribute('href', 'https://example.invalid/receipt');
    expect(receipt).toHaveBeenCalledExactlyOnceWith(approvedPayment.merchantUid, expect.any(AbortSignal));
});

it('카카오페이 테스트 링크를 열지 않아도 일치하는 주문의 결제 확인서를 보여줘요', async () => {
    const receiptUrl = 'https://mockup-pg-web.kakao.com/v1/confirmation/p/test/fixture';
    vi.spyOn(memberService, 'getTestPlanReceipt').mockResolvedValue({
        type: 'PRO_TEST', merchantUid: approvedPayment.merchantUid, receiptUrl,
    });
    show({ ...plan, testPayment: approvedPayment, offer: { gatewayTestCheckout: true } });
    fireEvent.click(screen.getByRole('button', { name: '프로 결제 상세 보기' }));
    fireEvent.click(await screen.findByRole('button', { name: '영수증 확인' }));
    const confirmation = await screen.findByRole('dialog', { name: 'TEST 결제 확인서' });
    const details = within(confirmation);
    expect(confirmation).toHaveTextContent(approvedPayment.merchantUid);
    expect(details.getByRole('button', { name: '주문번호 복사' })).toBeInTheDocument();
    expect(details.getByText('9,900원')).toBeInTheDocument();
    expect(details.getByText(/증빙용 영수증/)).toBeInTheDocument();
    expect(details.queryByRole('link', { name: '영수증 보기' })).toBeNull();
    expect(details.getByRole('link', { name: '카카오페이 테스트 페이지' })).toHaveAttribute('href', receiptUrl);
});

it('전표를 제공하지 않은 카카오페이 시험 주문은 검증된 승인 내역만 보여줘요', async () => {
    vi.spyOn(memberService, 'getTestPlanReceipt').mockResolvedValue({
        type: 'PRO_TEST', merchantUid: approvedPayment.merchantUid, receiptUrl: null,
    });
    show({ ...plan, testPayment: approvedPayment, offer: { gatewayTestCheckout: true } });
    fireEvent.click(screen.getByRole('button', { name: '프로 결제 상세 보기' }));
    fireEvent.click(await screen.findByRole('button', { name: '영수증 확인' }));
    const confirmation = await screen.findByRole('dialog', { name: 'TEST 결제 확인서' });
    expect(confirmation).toHaveTextContent(approvedPayment.merchantUid);
    expect(within(confirmation).queryByRole('link')).toBeNull();
});

it('조회한 주문번호와 다른 영수증은 링크와 확인서에 표시하지 않아요', async () => {
    vi.spyOn(memberService, 'getTestPlanReceipt').mockResolvedValue({
        type: 'PRO_TEST', merchantUid: 'PRO-other', receiptUrl: 'https://mockup-pg-web.kakao.com/v1/confirmation/p/test/other',
    });
    show({ ...plan, testPayment: approvedPayment, offer: { gatewayTestCheckout: true } });
    fireEvent.click(screen.getByRole('button', { name: '프로 결제 상세 보기' }));
    fireEvent.click(await screen.findByRole('button', { name: '영수증 확인' }));
    expect(await screen.findByText('영수증을 확인하지 못했어요.')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '카카오페이 테스트 페이지' })).toBeNull();
    expect(screen.queryByText('TEST 결제 확인서')).toBeNull();
});

it('이전 결제의 승인 시각과 이용 종료일, 영수증을 해당 주문 기준으로 보여줘요', async () => {
    const receipt = vi.spyOn(memberService, 'getTestPlanReceipt').mockResolvedValue({ receiptUrl: 'https://example.invalid/older' });
    const previous = { ...approvedPayment, merchantUid: 'PROprevious', amount: 12900,
        approvedAt: '2026-11-04T04:26:09Z', periodEnd: '2026-12-04T04:26:09Z' };
    show({ ...plan, testPayment: approvedPayment, proUntil: '2027-01-04T04:26:09Z', testPayments: [approvedPayment, previous] });
    const history = within(screen.getByRole('region', { name: '결제 내역' }));
    const orders = history.getAllByRole('listitem');
    expect(orders).toHaveLength(2);
    expect(orders[0]).toHaveTextContent('9,900원');
    expect(orders[1]).toHaveTextContent('12,900원');
    fireEvent.click(within(orders[1]).getByRole('button', { name: /프로 결제 상세 보기/ }));
    const dialog = within(await screen.findByRole('dialog', { name: '프로 결제 완료' }));
    expect(dialog.getByText(/2026년 11월 4일/)).toBeInTheDocument();
    expect(dialog.getByText(/2026년 12월 4일/)).toBeInTheDocument();
    expect(dialog.queryByText(/2027년 1월 4일/)).toBeNull();
    fireEvent.click(dialog.getByRole('button', { name: '영수증 확인' }));
    expect(await dialog.findByRole('link', { name: '영수증 보기' })).toHaveAttribute('href', 'https://example.invalid/older');
    expect(receipt).toHaveBeenCalledExactlyOnceWith(previous.merchantUid, expect.any(AbortSignal));
});
