import PortOne from '@portone/browser-sdk/v2';
import usePaymentHandoff, { PAYMENT_HANDOFF } from './usePaymentHandoff';
import memberService from '../services/memberService';
import { assertCurrentSession, currentSession } from '../api/sessionScope';
import { paymentMethodBrand, paymentMethodRequest, paymentWasCancelled, type PaymentMethod, type PaymentGatewayResult, type RequestCheckout, type CheckoutRequest } from '../utils/paymentMethods';

type Preparation = Parameters<typeof memberService.prepareTestPlanPayment>;

export default function usePlanTestPayment(onReturn: Parameters<typeof usePaymentHandoff>[0]) {
    const handoff = usePaymentHandoff(onReturn);
    return async (memberId: Preparation[0], checkout: Preparation[1], method: PaymentMethod, expectedPaymentId?: string | null) => {
        if (method?.testOnly !== true) throw new Error('테스트 결제 수단을 다시 선택해주세요.');
        const { epoch } = currentSession();
        const requested = { brand: paymentMethodBrand(method), channelKey: method.channelKey };
        const prepared = await memberService.prepareTestPlanPayment(memberId, { ...checkout, paymentMethod: requested });
        assertCurrentSession(epoch);
        if ((expectedPaymentId && prepared.merchantUid !== expectedPaymentId)
            || prepared.amount !== checkout.amount || prepared.paymentMethod?.brand !== requested.brand
            || prepared.paymentMethod?.channelKey !== requested.channelKey || !prepared.storeId || !prepared.merchantUid) {
            throw new Error('테스트 결제 조건을 다시 확인해주세요.');
        }

        const { merchantUid, storeId, amount, productName } = prepared;
        const request: CheckoutRequest = {
            storeId, paymentId: merchantUid, orderName: productName, totalAmount: amount, currency: 'KRW',
            ...paymentMethodRequest(method, prepared),
            redirectUrl: window.location.origin + '/my-page',
        };
        const resolvedPlan = await memberService.dispatchTestPlanPayment(memberId, merchantUid, prepared.dispatched === true);
        assertCurrentSession(epoch);
        if (resolvedPlan) return resolvedPlan;
        const reference = { merchantUid };
        const result = await handoff(reference, () => {
            assertCurrentSession(epoch);
            return (PortOne.requestPayment as RequestCheckout)(request);
        }).catch((error: PaymentGatewayResult): PaymentGatewayResult => {
            if (paymentWasCancelled(error, method)) return { code: 'PAY_PROCESS_CANCELED' };
            assertCurrentSession(epoch);
            onReturn(reference);
            throw error;
        });
        if (result === PAYMENT_HANDOFF) return null;
        assertCurrentSession(epoch);
        if (result == null) { handoff(reference); return null; }
        if (paymentWasCancelled(result, method)) {
            onReturn(reference);
            return null;
        }
        if (result.code !== undefined || result.paymentId !== merchantUid) {
            if (result.paymentId == null || result.paymentId === merchantUid) onReturn(reference);
            throw new Error('테스트 결제 결과를 확인하지 못했어요.');
        }
        return memberService.verifyTestPlanPayment(memberId, merchantUid);
    };

}
