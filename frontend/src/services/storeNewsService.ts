import api from '../api/axios';
import { publicPhotoForm } from '../utils/publicPhotoForm';
import type { Id, Page, PageParams } from './index';
import type { FeedConfiguration, FeedImage } from './feedService';

type NewsConfiguration = FeedConfiguration & {
    benefitApprovalEnabled: boolean; benefitDesignEnabled: boolean; benefitEventsEnabled: boolean;
};
type StoreChoice = {
    id: number; name: string; category: string; address: string; mainImageUrl?: string | null;
    reservationEnabled: boolean; waitingEnabled: boolean;
};
type NewsQuery = PageParams & { state?: string; storeId?: Id };
type NewsWrite = {
    storeId: Id; title: string; content: string; newsType: string; startsAt?: string | null; endsAt?: string | null;
    conditions?: string | null; feedEnabled: boolean; mediaIds?: readonly Id[]; draft: boolean; revision?: number | null;
    clientRequestId?: string; benefitRequested?: boolean; design?: string | null;
};
type News = {
    id: number; storeId: number; storeName: string; storeAddress: string; storeCategory: string; mainImageUrl?: string | null;
    title: string | null; content: string | null; newsType: string; startsAt?: string | null; endsAt?: string | null;
    conditions?: string | null; periodStatus: string; feedEnabled: boolean; state: string; revision: number;
    feedPostId?: number | null; images: FeedImage[]; createdAt: string; updatedAt: string; benefitState: string;
    benefitRequestedAt?: string | null; benefitReviewedAt?: string | null; benefitReviewNote?: string | null;
    design?: string | null; publicId: string; storePublicId: string;
};
type BenefitReview = { revision: number; approved: boolean; note?: string | null };

export default {
    upload: async (file: Blob) => {
        const form = new FormData(); form.append('file', file);
        return api.post<FeedImage>('/api/store-news/media', await publicPhotoForm(form));
    },
    applications: (params: NewsQuery, signal?: AbortSignal) => api.get<Page<News>>('/api/admin/promotions/applications', { params, signal }),
    application: (id: Id, signal?: AbortSignal) => api.get<News>(`/api/admin/promotions/applications/${id}`, { signal }),
    review: (id: Id, values: BenefitReview) => api.patch<News>(`/api/admin/promotions/applications/${id}`, values),
    config: (signal?: AbortSignal) => api.get<NewsConfiguration>('/api/store-news/config', { signal }),
    stores: (signal?: AbortSignal) => api.get<StoreChoice[]>('/api/store-news/stores', { signal }),
    mine: (params: NewsQuery, signal?: AbortSignal) => api.get<Page<News>>('/api/store-news/me', { params, signal }),
    detail: (id: Id, signal?: AbortSignal) => api.get<News>(`/api/store-news/${id}`, { signal }),
    create: (values: NewsWrite) => api.post<News>('/api/store-news', values),
    update: (id: Id, values: NewsWrite) => api.put<News>(`/api/store-news/${id}`, values),
    remove: (id: Id, draftRevision?: number | null, expectedRevision?: number | null) => api.delete<void>(`/api/store-news/${id}`, {
        params: expectedRevision == null ? { draftRevision } : { expectedRevision },
    }),
};
