import api from '../api/axios';
import { API_ENDPOINTS } from '../constants';
import type { Id } from './index';
import type { PaymentReceipt } from './paymentService';

type ReservationSummary = {
    id: number; storeName: string; reservationCode: string; reservationDate: string;
    reservationTime: string; guestCount: number; memberName: string;
};
type PaymentStatus = {
    type: string; merchantUid: string; status: string; amount: number; payMethod?: string | null;
    payProvider?: string | null; refundedAmount?: number | null; reservation?: ReservationSummary | null;
};

const paymentResultService = {
    /** 본인 결제의 서버 기록만 조회하며 PG 검증·환불을 실행하지 않는다. */
    getStatus: (type: string, merchantUid: string) => api.get<PaymentStatus>(API_ENDPOINTS.PAYMENT.STATUS, { params: { type, merchantUid } }),
    getReservationStatus: (reservationId: Id) => api.get<PaymentStatus>(API_ENDPOINTS.PAYMENT.RESERVATION_STATUS(reservationId)),
    getAdReceipt: (merchantUid: string, signal?: AbortSignal) => api.get<PaymentReceipt>(API_ENDPOINTS.PAYMENT.RECEIPT, { params: { type: 'ad', merchantUid }, signal }),
    getReservationReceiptPdf: (merchantUid: string, signal?: AbortSignal) => api.get<Blob>(`${API_ENDPOINTS.PAYMENT.RECEIPT}/pdf`,
        { params: { merchantUid }, responseType: 'blob', signal }),
};

export default paymentResultService;
