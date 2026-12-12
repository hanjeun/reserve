import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import usePlanTestPayment from '../usePlanTestPayment';
import { configuredPaymentMethods, planTestPaymentMethods, readPaymentDevice } from '../../utils/paymentMethods';

const fixture = vi.hoisted(() => ({
    prepare: vi.fn(), dispatch: vi.fn(), verify: vi.fn(), sdk: vi.fn(),
}));
vi.mock('@portone/browser-sdk/v2', () => ({ default: { requestPayment: fixture.sdk } }));
vi.mock('../usePaymentHandoff', () => ({ PAYMENT_HANDOFF: Symbol(), default: () => (_order, request) => request?.() }));
vi.mock('../../services/memberService', () => ({ default: { prepareTestPlanPayment: fixture.prepare, dispatchTestPlanPayment: fixture.dispatch,
    verifyTestPlanPayment: fixture.verify } }));

const testKey = 'channel-key-00000000-0000-4000-8000-000000000081';
const liveKey = 'channel-key-00000000-0000-4000-8000-000000000082';
const walletKey = 'channel-key-00000000-0000-4000-8000-000000000083';
const tossTestWalletKey = 'channel-key-00000000-0000-4000-8000-000000000084';
const cardRoute = { brand: 'CARD', channelKey: testKey };
const walletRoute = { brand: 'NAVERPAY', channelKey: walletKey };
const prepared = { merchantUid: 'PROsynthetic1', storeId: 'store-fixture', productName: 'RESERVE 프로 1개월', amount: 9900,
    testCardChannelKey: testKey, paymentMethod: cardRoute };
const env = { DEV: true, VITE_PORTONE_PAYMENT_ENV: 'TEST', VITE_PORTONE_KCP_TEST_CHANNEL_KEY: testKey, VITE_PORTONE_TOSS_CHANNEL_KEY: liveKey };
const method = { ...configuredPaymentMethods(env, prepared)[0], cardCompany: 'SHINHAN_CARD' };
const checkout = { policyVersion: 'pro-card-test-v2', amount: 9900, termsAccepted: true, renew: false };

beforeEach(() => {
    vi.resetAllMocks();
    fixture.prepare.mockResolvedValue(prepared);
    fixture.sdk.mockResolvedValue({ paymentId: prepared.merchantUid });
    fixture.verify.mockResolvedValue({ pro: true });
});

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

it('preserves the card-only contract for the legacy prepared checkout', () => {
    expect(configuredPaymentMethods(env, prepared)).toEqual([expect.objectContaining({ payMethod: 'CARD', testOnly: true, channelKey: testKey })]);
    expect(configuredPaymentMethods({ ...env, DEV: false }, prepared)).toEqual([]);
    expect(configuredPaymentMethods({ ...env, VITE_PORTONE_KCP_TEST_CHANNEL_KEY: liveKey }, prepared)).toEqual([]);
});

it('dispatches the recorded order before SDK and uses the server plan after verification', async () => {
    const { result } = renderHook(() => usePlanTestPayment(vi.fn()));
    await expect(result.current(81, checkout, method)).resolves.toEqual({ pro: true });
    expect(fixture.prepare).toHaveBeenCalledExactlyOnceWith(81, { ...checkout, paymentMethod: cardRoute });
    expect(fixture.dispatch).toHaveBeenCalledExactlyOnceWith(81, prepared.merchantUid, false);
    expect(fixture.dispatch).toHaveBeenCalledBefore(fixture.sdk);
    expect(fixture.sdk).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        paymentId: prepared.merchantUid, totalAmount: 9900, currency: 'KRW', channelKey: testKey, payMethod: 'CARD',
    }));
    expect(fixture.verify).toHaveBeenCalledExactlyOnceWith(81, prepared.merchantUid);
});

it('reopens a dispatched order using the same payment ID', async () => {
    fixture.prepare.mockResolvedValueOnce({ ...prepared, dispatched: true });
    const { result } = renderHook(() => usePlanTestPayment(vi.fn()));

    await expect(result.current(81, checkout, method, prepared.merchantUid)).resolves.toEqual({ pro: true });
    expect(fixture.dispatch).toHaveBeenCalledExactlyOnceWith(81, prepared.merchantUid, true);
    expect(fixture.sdk).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ paymentId: prepared.merchantUid }));
});

it('기존 주문을 다시 열 때 주문번호가 바뀌면 새 결제창을 열지 않아요', async () => {
    const { result } = renderHook(() => usePlanTestPayment(vi.fn()));
    await expect(result.current(81, checkout, method, 'PROprevious')).rejects.toThrow('테스트 결제 조건');
    expect(fixture.dispatch).not.toHaveBeenCalled();
    expect(fixture.sdk).not.toHaveBeenCalled();
    expect(fixture.verify).not.toHaveBeenCalled();
});

it('uses an order reconciled before reopening without calling the SDK', async () => {
    fixture.prepare.mockResolvedValueOnce({ ...prepared, dispatched: true });
    const approvedPlan = { pro: true, offer: { gatewayTestCheckout: true } };
    fixture.dispatch.mockResolvedValueOnce(approvedPlan);
    const { result } = renderHook(() => usePlanTestPayment(vi.fn()));

    await expect(result.current(81, checkout, method)).resolves.toBe(approvedPlan);
    expect(fixture.dispatch).toHaveBeenCalledExactlyOnceWith(81, prepared.merchantUid, true);
    expect(fixture.sdk).not.toHaveBeenCalled();
    expect(fixture.verify).not.toHaveBeenCalled();
});

it('reuses Naver Pay request details for the Pro item and keeps the mobile return path', async () => {
    const methods = configuredPaymentMethods({ ...env, VITE_PORTONE_NAVERPAY_TEST_CHANNEL_KEY: walletKey });
    const wallet = methods.find(option => option.id === 'NAVERPAY');
    fixture.prepare.mockResolvedValueOnce({ ...prepared, paymentMethod: walletRoute });
    const { result } = renderHook(() => usePlanTestPayment(vi.fn()));
    await expect(result.current(81, checkout, wallet)).resolves.toEqual({ pro: true });
    expect(fixture.prepare).toHaveBeenCalledExactlyOnceWith(81, { ...checkout, paymentMethod: walletRoute });
    expect(fixture.sdk).toHaveBeenCalledWith(expect.objectContaining({
        paymentId: prepared.merchantUid, channelKey: walletKey, payMethod: 'EASY_PAY',
        windowType: { pc: 'POPUP', mobile: 'REDIRECTION' }, redirectUrl: window.location.origin + '/my-page',
        bypass: { naverpay: { productItems: [{ categoryType: 'ETC', categoryId: 'ETC', uid: 'reserve-pro-month', name: prepared.productName, count: 1 }] } },
    }));
});

it.each([
    ['KAKAOPAY', walletKey, 'Mozilla/5.0 Chrome/131 Safari/537.36'],
    ['SAMSUNGPAY', tossTestWalletKey, 'Mozilla/5.0 (Linux; Android 15; SM-S921N) SamsungBrowser/28 Mobile Safari/537.36'],
    ['APPLEPAY', tossTestWalletKey, 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Version/18.0 Mobile Safari/604.1'],
])('sends the approved %s TEST route to PortOne and verifies the same Pro order', async (brand, channelKey, userAgent) => {
    vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(userAgent);
    vi.stubGlobal('ApplePaySession', { canMakePayments: () => true });
    const route = { brand, channelKey };
    const walletEnv = { ...env, VITE_PORTONE_CHANNEL_KEY: walletKey, VITE_PORTONE_TOSS_CHANNEL_KEY: tossTestWalletKey,
        VITE_PORTONE_TOSS_TEST_EASY_PAY_PROVIDERS: 'SAMSUNGPAY,APPLEPAY' };
    const wallet = planTestPaymentMethods([route], readPaymentDevice(), walletEnv).find(option => option.brand === brand);
    fixture.prepare.mockResolvedValueOnce({ ...prepared, paymentMethod: route });

    const { result } = renderHook(() => usePlanTestPayment(vi.fn()));
    await expect(result.current(81, checkout, wallet)).resolves.toEqual({ pro: true });
    expect(fixture.prepare).toHaveBeenCalledExactlyOnceWith(81, { ...checkout, paymentMethod: route });
    expect(fixture.dispatch).toHaveBeenCalledBefore(fixture.sdk);
    expect(fixture.sdk).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        paymentId: prepared.merchantUid, totalAmount: 9900, channelKey, payMethod: 'EASY_PAY',
        easyPay: { easyPayProvider: brand }, redirectUrl: window.location.origin + '/my-page',
    }));
    expect(fixture.verify).toHaveBeenCalledExactlyOnceWith(81, prepared.merchantUid);
});

it('keeps missing and live methods out of the gateway', async () => {
    const { result } = renderHook(() => usePlanTestPayment(vi.fn()));
    await expect(result.current(81, checkout, null)).rejects.toThrow('테스트 결제 수단을 다시 선택해주세요.');
    await expect(result.current(81, checkout, { ...method, testOnly: false })).rejects.toThrow('테스트 결제 수단을 다시 선택해주세요.');
    expect(fixture.prepare).not.toHaveBeenCalled();
    expect(fixture.dispatch).not.toHaveBeenCalled();
    expect(fixture.sdk).not.toHaveBeenCalled();
    expect(fixture.verify).not.toHaveBeenCalled();
});

it('does not open a checkout for an unpinned channel or changed price', async () => {
    fixture.prepare.mockResolvedValueOnce({ ...prepared, paymentMethod: walletRoute });
    fixture.prepare.mockResolvedValueOnce({ ...prepared, amount: 1 });
    const { result } = renderHook(() => usePlanTestPayment(vi.fn()));
    await expect(result.current(81, checkout, method)).rejects.toThrow('테스트 결제 조건을 다시 확인해주세요.');
    await expect(result.current(81, checkout, method)).rejects.toThrow('테스트 결제 조건을 다시 확인해주세요.');
    expect(fixture.dispatch).not.toHaveBeenCalled();
});

it('does not use checkout results for another order', async () => {
    fixture.sdk.mockResolvedValueOnce({ paymentId: 'PROdifferent' });
    const returned = vi.fn();
    const { result } = renderHook(() => usePlanTestPayment(returned));
    await expect(result.current(81, checkout, method)).rejects.toThrow('테스트 결제 결과를 확인하지 못했어요.');
    expect(returned).not.toHaveBeenCalled();
    expect(fixture.verify).not.toHaveBeenCalled();
});

it('recovers the dispatched order on a closed window or a lost SDK response', async () => {
    const returned = vi.fn();
    const { result } = renderHook(() => usePlanTestPayment(returned));
    fixture.sdk.mockResolvedValueOnce({ code: 'PAY_PROCESS_CANCELED' });
    await expect(result.current(81, checkout, method)).resolves.toBeNull();
    expect(returned).toHaveBeenCalledExactlyOnceWith({ merchantUid: prepared.merchantUid });
    returned.mockClear();
    fixture.sdk.mockRejectedValueOnce(new Error('connection lost'));
    await expect(result.current(81, checkout, method)).rejects.toThrow('connection lost');
    expect(returned).toHaveBeenCalledExactlyOnceWith({ merchantUid: prepared.merchantUid });
    expect(fixture.verify).not.toHaveBeenCalled();
});
