import api from '../api/axios';
import { API_ENDPOINTS } from '../constants';
import type { Id } from './index';

export type PaymentReceipt = {
    type: string; merchantUid: string; receiptUrl: string | null; payMethod: string | null; payProvider: string | null;
};
type ReceiptRequest = { type: string; merchantUid: string; inquiryId?: Id | null };
type CheckoutReturn = {
    merchantUid: string; outcome: 'INCOMPLETE' | 'STATUS' | 'REVIEW_REQUIRED';
    storeId: number | null; storePublicId: string | null;
};
type PaymentRequest = {
    reservationId: Id; amount: number; productName: string;
    buyerName?: string; buyerEmail?: string; buyerTel?: string; pgProvider?: string;
};
type PreparedPayment = PaymentRequest & { merchantUid: string; storeId: string };
type PaymentVerification = { merchantUid: string; reservationId: Id; impUid?: string };
type RefundRequest = { paymentId?: Id; reservationId?: Id; refundAmount?: number; refundReason?: string };
type Payment = {
    paymentId: number; reservationId: number; impUid?: string | null; merchantUid: string; amount: number;
    payMethod?: string | null; pgProvider?: string | null; status: string; productName: string;
    buyerName?: string | null; buyerEmail?: string | null; buyerTel?: string | null; refundAmount?: number | null;
    refundReason?: string | null; paidAt?: string | null; refundedAt?: string | null; createdAt: string;
};
type RefundPreview = { refundAmount: number; refundRate: number; reason: string };

const paymentService = {
    lookupReceipt: (request: ReceiptRequest) => api.post<PaymentReceipt>(API_ENDPOINTS.PAYMENT_OPERATIONS.RECEIPT_LOOKUP, request),
    checkReturn: (merchantUid: string) => api.post<CheckoutReturn>(API_ENDPOINTS.PAYMENT.CHECKOUT_RETURN, { merchantUid }),
    /** 포트원 설정 정보 (V2 storeId). 결제 준비 응답에도 storeId 가 실려 오므로 현재 호출처는 없다. */
    getConfig: () => api.get<{ storeId: string }>(API_ENDPOINTS.PAYMENT.CONFIG),

    /** 결제 준비 — { merchantUid, amount, ... } 반환 */
    prepare: (data: PaymentRequest) => api.post<PreparedPayment>(API_ENDPOINTS.PAYMENT.PREPARE, data),

    /** 결제 검증 및 완료 처리 */
    verify: (data: PaymentVerification) => api.post<Payment>(API_ENDPOINTS.PAYMENT.VERIFY, data),

    /** 환불 */
    refund: (data: RefundRequest) => api.post<Payment>(API_ENDPOINTS.PAYMENT.REFUND, data),

    /** 내 결제 내역 */
    getMyPayments: () => api.get<Payment[]>(API_ENDPOINTS.PAYMENT.MY_PAYMENTS),

    /** 환불 예상 금액 조회 */
    getRefundPreview: (reservationId: Id) =>
        api.get<RefundPreview>(API_ENDPOINTS.PAYMENT.REFUND_PREVIEW(reservationId)),
};

export default paymentService;
