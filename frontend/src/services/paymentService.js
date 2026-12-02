
import api from '../api/axios';
import { API_ENDPOINTS } from '../constants';

const paymentService = {
    /** 본인 결제의 서버 기록만 조회하며 PG 검증·환불을 실행하지 않는다. */
    getStatus: (type, merchantUid) => api.get(API_ENDPOINTS.PAYMENT.STATUS, { params: { type, merchantUid } }),
    getReservationStatus: reservationId => api.get(API_ENDPOINTS.PAYMENT.RESERVATION_STATUS(reservationId)),
    getReceipt: (type, merchantUid, signal) => api.get(API_ENDPOINTS.PAYMENT.RECEIPT, { params: { type, merchantUid }, signal }),
    getReservationReceiptPdf: (merchantUid, signal) => api.get(`${API_ENDPOINTS.PAYMENT.RECEIPT}/pdf`,
        { params: { merchantUid }, responseType: 'blob', signal }),
    lookupReceipt: request => api.post(API_ENDPOINTS.PAYMENT_OPERATIONS.RECEIPT_LOOKUP, request),
    checkReturn: merchantUid => api.post(API_ENDPOINTS.PAYMENT.CHECKOUT_RETURN, { merchantUid }),
    /** 포트원 설정 정보 (V2 storeId). 결제 준비 응답에도 storeId 가 실려 오므로 현재 호출처는 없다. */
    getConfig: () => api.get(API_ENDPOINTS.PAYMENT.CONFIG),

    /** 결제 준비 — { merchantUid, amount, ... } 반환 */
    prepare: (data) => api.post(API_ENDPOINTS.PAYMENT.PREPARE, data),

    /** 결제 검증 및 완료 처리 */
    verify: (data) => api.post(API_ENDPOINTS.PAYMENT.VERIFY, data),

    /** 환불 */
    refund: (data) => api.post(API_ENDPOINTS.PAYMENT.REFUND, data),

    /** 내 결제 내역 */
    getMyPayments: () => api.get(API_ENDPOINTS.PAYMENT.MY_PAYMENTS),

    /** 환불 예상 금액 조회 */
    getRefundPreview: (reservationId) =>
        api.get(API_ENDPOINTS.PAYMENT.REFUND_PREVIEW(reservationId)),
};

export default paymentService;
