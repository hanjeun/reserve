import api from '../api/axios';
import type { Id, Page, PageParams } from './index';
import type { FeedImage, ReportRequest } from './feedService';

type PromotionQuery = PageParams & { storeId?: Id; newsType?: string; period?: string; keyword?: string };
type Promotion = {
    id: number; publicId: string; storeId: number; storePublicId: string; storeName: string; verifiedBusiness: boolean;
    storeAddress: string; storeCategory: string; mainImageUrl?: string | null; title: string; createdAt: string;
    updatedAt: string; newsType: string; design?: string | null; startsAt?: string | null; endsAt?: string | null;
    conditions?: string | null; periodStatus: string; state: string; revision: number; feedPostId?: number | null;
    feedEnabled: boolean; benefitVisible: boolean; images: FeedImage[];
};
type PromotionSummary = Promotion & { excerpt: string; likeCount: number; liked: boolean };
export type PromotionDetail = Promotion & { content: string; reservationEnabled: boolean; waitingEnabled: boolean };

// 공개 소식 읽기와 회원 신고. 작성·수정은 가게 소식 관리 API에서 처리한다.
export default {
    // 공개 조회 오류가 인증 상태를 바꾸지 않게 한다.
    getList: (params: PromotionQuery, signal?: AbortSignal) => api.get<Page<PromotionSummary>>('/api/promotions/public', { params, signal, skipAuthRefresh: true }),
    getDetail: (id: Id, signal?: AbortSignal) => api.get<PromotionDetail>(`/api/promotions/public/${id}`, { signal, skipAuthRefresh: true }),
    report: (id: Id, data: ReportRequest) => api.post<void>(`/api/promotions/public/${id}/reports`, data),
};
