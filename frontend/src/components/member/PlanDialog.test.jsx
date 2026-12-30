import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App, ConfigProvider } from 'antd';
import { afterEach, expect, it, vi } from 'vitest';
import PlanDialog from './PlanDialog';

const plan = { business: true, pro: false, registeredStores: 2, storeLimit: 5, freeStoreLimit: 5, proStoreLimit: 20,
    offer: { monthlyPriceDraftWon: 9900, testPolicyVersion: 'pro-test-v2' } };
const testCard = 'channel-key-00000000-0000-4000-8000-000000000081';
const testWallet = 'channel-key-00000000-0000-4000-8000-000000000082';
const gatewayOffer = { monthlyPriceDraftWon: 9900, gatewayTestCheckout: true, testPolicyVersion: 'pro-card-test-v2',
    gatewayTestMethods: [{ brand: 'CARD', channelKey: testCard }, { brand: 'NAVERPAY', channelKey: testWallet }] };
const enableTestMethods = () => {
    vi.stubEnv('DEV', true);
    vi.stubEnv('VITE_PORTONE_PAYMENT_ENV', 'TEST');
    vi.stubEnv('VITE_PORTONE_KCP_TEST_CHANNEL_KEY', testCard);
    vi.stubEnv('VITE_PORTONE_NAVERPAY_TEST_CHANNEL_KEY', testWallet);
};
afterEach(() => vi.unstubAllEnvs());

it('offers a single full-card keyboard action to read checkout details and restores focus on back', async () => {
    const user = userEvent.setup();
    const onTestCheckout = vi.fn();
    render(<App><PlanDialog open onClose={vi.fn()} plan={plan} onTestCheckout={onTestCheckout} /></App>);
    const dialog = screen.getByRole('dialog', { name: '플랜 보기' });
    expect(dialog.closest('.ant-modal-root')).toHaveClass('reserve-plan-modal', 'reserve-modal-sheet-content');
    expect(dialog.querySelector('.ant-modal-footer')).toBeNull();
    const card = screen.getByRole('region', { name: '프로 플랜' });
    const action = within(card).getByRole('button', { name: '결제 안내 보기' });
    expect(within(card).getByText('9,900원')).toBeInTheDocument();
    expect(card.querySelector('.reserve-plan-card-icon .anticon-sparkle')).toBeInTheDocument();
    expect(action).toHaveClass('reserve-plan-card-action');
    expect(within(card).getAllByRole('button')).toEqual([action]);
    expect(within(screen.getByRole('region', { name: '무료 플랜' })).queryByRole('button')).toBeNull();
    action.focus();
    await user.keyboard('{Enter}');
    await screen.findByText('프로 결제 안내');
    expect(dialog.querySelector('.ant-modal-footer')).toContainElement(screen.getByRole('button', { name: '모의 결제 승인' }));
    expect(onTestCheckout).not.toHaveBeenCalled();
    const back = await screen.findByRole('button', { name: '플랜으로 돌아가기' });
    await waitFor(() => expect(back).toHaveFocus());
    await user.click(back);
    await waitFor(() => expect(screen.getByRole('button', { name: '결제 안내 보기' })).toHaveFocus());
    expect(dialog.querySelector('.ant-modal-footer')).toBeNull();
});

it('keeps the current pro plan card informational', () => {
    render(<App><PlanDialog open onClose={vi.fn()} plan={{ ...plan, pro: true }} /></App>);
    expect(screen.getByRole('dialog').querySelector('.ant-modal-footer')).toBeNull();
    const card = screen.getByRole('region', { name: '프로 플랜' });
    expect(within(card).getByText('현재 플랜')).toBeInTheDocument();
    expect(within(card).queryByRole('button')).toBeNull();
});

it.each([
    [null, '테스트 카드 결제가 연결되면 진행할 수 있어요.'],
    ['PRO-pending', '요금제 관리에서 새로고침을 눌러 기존 테스트 결제 결과를 확인해주세요.'],
])('shows a disabled card checkout in the standard plan dialog (%s)', async (pendingTestPaymentId, notice) => {
    const user = userEvent.setup();
    render(<ConfigProvider theme={{ token: { motion: false } }}><App>
        <PlanDialog management open onClose={vi.fn()} plan={{ ...plan, offer: { monthlyPriceDraftWon: 9900, pendingTestPaymentId } }} />
    </App></ConfigProvider>);
    await user.click(screen.getByRole('button', { name: '결제 안내 보기' }));
    const dialog = await screen.findByRole('dialog', { name: '프로 결제 안내' });
    expect(within(dialog).getByRole('button', { name: '카드결제 TEST' })).toBeDisabled();
    expect(within(dialog).getByRole('button', { name: '9,900원 결제하기' })).toBeDisabled();
    expect(within(dialog).getByRole('button', { name: '9,900원 결제하기' })).toHaveAccessibleDescription(notice);
    expect(screen.queryByRole('button', { name: /모의 결제 승인|테스트 결제 계속하기/ })).toBeNull();
});

it('requires checkout terms and records renewal as a separate optional choice', async () => {
    const user = userEvent.setup();
    const onTestCheckout = vi.fn();
    render(<App><PlanDialog open onClose={vi.fn()} plan={plan} onTestCheckout={onTestCheckout} /></App>);
    await user.click(screen.getByRole('button', { name: '결제 안내 보기' }));
    const approve = await screen.findByRole('button', { name: '모의 결제 승인' });
    const renewal = screen.getByRole('checkbox', { name: /모의 자동 갱신/ });
    expect(renewal).not.toBeChecked();
    expect(approve).toBeDisabled();
    await user.click(screen.getByRole('checkbox', { name: /모의 결제 금액과 이용·환불 조건/ }));
    await user.click(approve);
    expect(onTestCheckout).toHaveBeenCalledExactlyOnceWith({ policyVersion: 'pro-test-v2', amount: 9900, termsAccepted: true, renew: false });
});

it('shows the old prepared order amount separately from the new monthly price', async () => {
    enableTestMethods();
    const user = userEvent.setup();
    const onTestCheckout = vi.fn();
    const offer = { ...gatewayOffer, gatewayTestResumeAmountWon: 19900, testPolicyVersion: 'pro-card-test-v1' };
    render(<App><PlanDialog open onClose={vi.fn()} plan={{ ...plan, offer }} onTestCheckout={onTestCheckout} /></App>);
    expect(screen.getByText('9,900원')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '결제 안내 보기' }));
    expect(await screen.findByText('19,900원')).toBeInTheDocument();
    const pay = screen.getByRole('button', { name: '19,900원 결제하기' });
    expect(pay.closest('.ant-modal-footer')).toContainElement(screen.getByRole('checkbox', { name: /테스트 결제 금액과 이용 조건/ }));
    await user.click(screen.getByRole('checkbox', { name: /테스트 결제 금액과 이용 조건/ }));
    expect(pay).toBeDisabled();
    await user.click(screen.getByRole('button', { name: '신한', exact: true }));
    await user.click(pay);
    expect(onTestCheckout).toHaveBeenCalledExactlyOnceWith({ policyVersion: 'pro-card-test-v1', amount: 19900, termsAccepted: true, renew: false },
        expect.objectContaining({ channelKey: testCard, payMethod: 'CARD', cardCompany: 'SHINHAN_CARD', testOnly: true }));
});

it('selects and submits an approved wallet in the original plan checkout', async () => {
    enableTestMethods();
    const user = userEvent.setup();
    const onTestCheckout = vi.fn();
    render(<App><PlanDialog open onClose={vi.fn()} plan={{ ...plan, offer: gatewayOffer }} onTestCheckout={onTestCheckout} /></App>);
    await user.click(screen.getByRole('button', { name: '결제 안내 보기' }));
    const dialog = await screen.findByRole('dialog', { name: '프로 결제 안내' });
    await user.click(within(dialog).getByRole('button', { name: '네이버페이 TEST', exact: true }));
    const pay = within(dialog).getByRole('button', { name: '9,900원 결제하기' });
    expect(pay).toBeDisabled();
    await user.click(within(dialog).getByRole('checkbox', { name: /테스트 결제 금액과 이용 조건/ }));
    expect(pay).toBeEnabled();
    await user.click(pay);
    expect(screen.getAllByRole('dialog')).toEqual([dialog]);
    expect(onTestCheckout).toHaveBeenCalledExactlyOnceWith({ policyVersion: 'pro-card-test-v2', amount: 9900, termsAccepted: true, renew: false },
        expect.objectContaining({ channelKey: testWallet, payMethod: 'EASY_PAY', testOnly: true }));
});

it('preselects the recorded wallet when reopening an unpaid order', async () => {
    enableTestMethods();
    const user = userEvent.setup();
    const onTestCheckout = vi.fn();
    const offer = { ...gatewayOffer, pendingTestPaymentId: 'PRObefore', gatewayTestMethods: [gatewayOffer.gatewayTestMethods[1]] };
    render(<ConfigProvider theme={{ token: { motion: false } }}><App>
        <PlanDialog open onClose={vi.fn()} plan={{ ...plan, offer }} onTestCheckout={onTestCheckout} />
    </App></ConfigProvider>);

    await user.click(screen.getByRole('button', { name: '결제 안내 보기' }));
    const dialog = await screen.findByRole('dialog', { name: '프로 결제 안내' });
    await waitFor(() => expect(within(dialog).getByRole('button', { name: '네이버페이 TEST', pressed: true })).toBeVisible());
    expect(within(dialog).queryByRole('button', { name: '카드결제 TEST' })).toBeNull();
    await user.click(within(dialog).getByRole('checkbox', { name: /테스트 결제 금액과 이용 조건/ }));
    await user.click(within(dialog).getByRole('button', { name: '9,900원 결제하기' }));
    expect(onTestCheckout).toHaveBeenCalledExactlyOnceWith({ policyVersion: gatewayOffer.testPolicyVersion, amount: 9900, termsAccepted: true, renew: false },
        expect.objectContaining({ brand: 'NAVERPAY', channelKey: testWallet }));
});

it('requires both choices to be considered again when the displayed offer changes', async () => {
    const user = userEvent.setup();
    const onTestCheckout = vi.fn();
    const dialog = value => <App><PlanDialog open onClose={vi.fn()} plan={value} onTestCheckout={onTestCheckout} /></App>;
    const view = render(dialog(plan));
    await user.click(screen.getByRole('button', { name: '결제 안내 보기' }));
    const approve = await screen.findByRole('button', { name: '모의 결제 승인' });
    await user.click(screen.getByRole('checkbox', { name: /모의 결제 금액과 이용·환불 조건/ }));
    await user.click(screen.getByRole('checkbox', { name: /모의 자동 갱신/ }));
    expect(approve).toBeEnabled();
    view.rerender(dialog({ ...plan, offer: { ...plan.offer, monthlyPriceDraftWon: 20900 } }));
    expect(approve).toBeDisabled();
    expect(screen.getByRole('checkbox', { name: /모의 자동 갱신/ })).not.toBeChecked();
    expect(onTestCheckout).not.toHaveBeenCalled();
});

it('shows business plan features and actual unlimited registration for administrators', () => {
    render(<App><PlanDialog open onClose={vi.fn()} plan={{ ...plan, storeLimit: null, unlimitedStoreRegistration: true }} /></App>);
    expect(within(screen.getByRole('region', { name: '프로 플랜' })).getByText('지점별 예약 통계 비교와 CSV')).toBeInTheDocument();
    expect(screen.getByText('관리자 계정은 가게를 제한 없이 등록할 수 있어요.')).toBeInTheDocument();
    expect(screen.getAllByText('가게 등록 한도 없음')).toHaveLength(2);
    expect(screen.queryByText(/^가게 \d+곳 등록$/)).toBeNull();
    expect(screen.queryByText('가게 AI 답변 미리보기')).toBeNull();
    expect(screen.queryByText('개인 회원의 AI 혜택은 검토 중이에요.')).toBeNull();
});

it('서버가 미리보기를 허용한 관리자에게만 가게 AI 답변 혜택을 표시해요', () => {
    render(<App><PlanDialog open onClose={vi.fn()} plan={{ ...plan, pro: true, storeLimit: null,
        unlimitedStoreRegistration: true, canPreviewStoreFaq: true }} /></App>);
    expect(screen.getByText('가게 AI 답변 미리보기')).toBeInTheDocument();
});

it.each([0, -1, null, 9900.5])('유효하지 않은 금액(%s)으로는 동의하거나 결제할 수 없어요', async monthlyPriceDraftWon => {
    const user = userEvent.setup();
    const onTestCheckout = vi.fn();
    const offer = { ...plan.offer, monthlyPriceDraftWon };
    render(<App><PlanDialog open onClose={vi.fn()} plan={{ ...plan, offer }} onTestCheckout={onTestCheckout} /></App>);
    await user.click(screen.getByRole('button', { name: '결제 안내 보기' }));
    expect(await screen.findByRole('button', { name: '모의 결제 승인' })).toBeDisabled();
    expect(screen.getByRole('checkbox', { name: /모의 결제 금액과 이용·환불 조건/ })).toBeDisabled();
    expect(onTestCheckout).not.toHaveBeenCalled();
});

it('정책과 금액이 같아도 모의 결제 동의를 결제사 테스트 주문에 재사용하지 않아요', async () => {
    enableTestMethods();
    const user = userEvent.setup();
    const onTestCheckout = vi.fn();
    const dialog = offer => <App><PlanDialog open onClose={vi.fn()} plan={{ ...plan, offer }} onTestCheckout={onTestCheckout} /></App>;
    const view = render(dialog(plan.offer));
    await user.click(screen.getByRole('button', { name: '결제 안내 보기' }));
    await user.click(await screen.findByRole('checkbox', { name: /모의 결제 금액과 이용·환불 조건/ }));
    view.rerender(dialog({ ...gatewayOffer, testPolicyVersion: plan.offer.testPolicyVersion }));
    await user.click(screen.getByRole('button', { name: '네이버페이 TEST' }));
    expect(screen.getByRole('checkbox', { name: /테스트 결제 금액과 이용 조건/ })).not.toBeChecked();
    expect(screen.getByRole('button', { name: '9,900원 결제하기' })).toBeDisabled();
    expect(onTestCheckout).not.toHaveBeenCalled();
});
