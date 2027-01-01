import api from '../api/axios';
import { publicPhotoForm } from '../utils/publicPhotoForm';
import { API_ENDPOINTS } from '../constants';
import type { Id, Page } from './index';

type CheckoutTerms = { policyVersion: string; amount: number; startDate: string; endDate: string };
type AdPayment = {
    adId: number; merchantUid: string; amount: number; productName: string; buyerName: string;
    buyerEmail: string; buyerTel?: string | null; storeId: string; checkoutTerms: CheckoutTerms;
};
type Advertisement = {
    id: number; storeId: number; storePublicId: string; storeName: string; adType: string;
    imageUrls?: string[] | null; title?: string | null; description?: string | null; bannerMotionKey?: string | null;
    startDate: string; endDate: string; amount: number; status: string; suspendReason?: string | null; createdAt: string;
};
type CancellationQuote = { mode: 'CANCEL_ONLY' | 'CHECK_PAYMENT' | 'FULL_REFUND' | 'UNAVAILABLE'; refundAmount: number | null };

const adService = {
    /** 광고 신청 + 결제 준비 — FormData (배너는 이미지 포함) */
    createAd: async (formData: FormData) => api.post<AdPayment>(API_ENDPOINTS.ADVERTISEMENT.CREATE, await publicPhotoForm(formData), {
        headers: { 'Content-Type': 'multipart/form-data' },
    }),
    /* 기존 광고의 결제 대기·실패 상태에서 재결제를 준비한다. */
    preparePayment: (id: Id) => api.post<AdPayment>(API_ENDPOINTS.ADVERTISEMENT.PREPARE_PAYMENT(id)),
    acceptPaymentTerms: (id: Id, merchantUid: string, terms: CheckoutTerms) => api.post<void>(API_ENDPOINTS.ADVERTISEMENT.PAYMENT_TERMS(id),
        { merchantUid, terms, termsAccepted: true }),
    verifyPayment: (merchantUid: string) => api.post<Advertisement>(API_ENDPOINTS.ADVERTISEMENT.VERIFY_PAYMENT, { merchantUid }),
    getCancellationQuote: (id: Id) => api.get<CancellationQuote>(API_ENDPOINTS.ADVERTISEMENT.CANCELLATION(id)),
    cancelAd: (id: Id) => api.delete<void>(API_ENDPOINTS.ADVERTISEMENT.CANCEL(id)),
    // 종료 상태 광고는 서버에서 소프트 삭제해 목록에서 숨긴다.
    removeAd: (id: Id) => api.delete<void>(API_ENDPOINTS.ADVERTISEMENT.REMOVE(id)),
    /** 배너 광고 콘텐츠(제목/설명/이미지) 수정 — FormData(이미지는 새로 올릴 때만 포함) */
    updateAd: async (id: Id, formData: FormData) => api.patch<Advertisement>(API_ENDPOINTS.ADVERTISEMENT.UPDATE(id), await publicPhotoForm(formData), {
        headers: { 'Content-Type': 'multipart/form-data' },
    }),
    getActiveAds: (adType: string) => api.get<Advertisement[]>(API_ENDPOINTS.ADVERTISEMENT.ACTIVE, { params: { type: adType } }),
    getMyAds: (page = 0, size = 20, storeId: Id | null = null, search = '', signal?: AbortSignal) => api.get<Page<Advertisement>>(API_ENDPOINTS.ADVERTISEMENT.MY_ADS, {
        ...(signal ? { signal } : {}),
        params: {
            page,
            size,
            ...(storeId ? { storeId } : {}),
            ...(search?.trim() ? { search: search.trim() } : {}),
        },
    }),
    // search: 가게 이름 부분 일치(관리자 광고 목록). 빈 문자열이면 파라미터를 아예 보내지 않는다 —
    // 서버는 null과 ""를 같게 취급하지만, 쿼리스트링에 빈 값이 남으면 React Query 캐시 키와
    // 요청 URL이 불필요하게 갈라진다.
    getAllAds: (page = 0, size = 50, search = '', signal?: AbortSignal) =>
        api.get<Page<Advertisement>>(API_ENDPOINTS.ADVERTISEMENT.ADMIN_ALL, {
            ...(signal ? { signal } : {}),
            params: { page, size, ...(search?.trim() ? { search: search.trim() } : {}) },
        }),
    suspendAd: (id: Id, reason: string) => api.patch<void>(API_ENDPOINTS.ADVERTISEMENT.ADMIN_SUSPEND(id), { reason }),

    /*
     * 측정 오류는 화면·예약 성공 결과와 분리한다. 전환은 서버가 현재 회원의 실제 예약을 검증한다.
     */
    recordImpression: (id: Id) => api.patch<void>(API_ENDPOINTS.ADVERTISEMENT.IMPRESSION(id)).catch(() => {}),
    recordClick: (id: Id) => api.patch<void>(API_ENDPOINTS.ADVERTISEMENT.CLICK(id)).catch(() => {}),
    recordConversion: (id: Id, reservationId: Id) =>
        api.patch<void>(API_ENDPOINTS.ADVERTISEMENT.CONVERSION(id), { reservationId }).catch(() => {}),
};

export default adService;
