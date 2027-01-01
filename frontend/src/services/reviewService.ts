import api from '../api/axios';
import { publicPhotoForm } from '../utils/publicPhotoForm';
import { API_ENDPOINTS } from '../constants';
import type { Id, MemberBadges, Page, PageParams } from './index';

type Write = { rating: number; title: string; content: string; authorAlias?: string | null };
type Create = Write & { reservationId: Id };
type Update = Write & { photoOrder?: readonly string[]; expectedVersion?: string };
type Like = { liked: boolean; likeCount: number };
type CommentCount = { commentCount: number };
type Comment = {
    id: number; content: string; createdAt: string; mine: boolean; authorName: string;
    authorPublicId?: string | null; authorAvatarUrl?: string | null; authorBadges?: MemberBadges | null;
};
export type ReviewPhoto = { id: number; url: string; width: number; height: number; thumbnailUrl: string; displayUrl: string };
export type Review = Write & {
    id: number; storeId: number; storePublicId: string; storeName: string; reservationId: number; mine: boolean;
    memberId?: number | null; memberName?: string | null; authorPublicId?: string | null; authorAvatarUrl?: string | null;
    authorBadges?: MemberBadges | null; editVersion?: string | null; ownerReply?: string | null;
    ownerRepliedAt?: string | null; moderationHidden: boolean; createdAt: string; createdAtFormatted: string;
    photos: ReviewPhoto[]; interactions?: (Like & CommentCount) | null;
};
type Cursor = { beforeId: number; beforeDate: string };
type StoreReviews = { content: Review[]; next: Cursor | null };
type ReviewQuery = Partial<Cursor> & { limit?: number; page?: number; focusId?: Id | null };

const reviewBody = (data: Create | Update, files?: readonly Blob[], removedPhotoIds?: readonly Id[]) => {
    if (!files?.length && !removedPhotoIds?.length) return data;
    const body = new FormData();
    body.append('review', new Blob([JSON.stringify(data)], { type: 'application/json' }));
    for (const file of files ?? []) body.append('photos', file);
    if (removedPhotoIds?.length) body.append('removedPhotoIds', new Blob([JSON.stringify(removedPhotoIds)], { type: 'application/json' }));
    return publicPhotoForm(body);
};

const reviewService = {
    createReview: async (data: Create, files?: readonly Blob[]) => api.post<Review>(API_ENDPOINTS.REVIEW.CREATE, await reviewBody(data, files)),
    getReviewsByStore: (storeId: Id, signal?: AbortSignal, params?: ReviewQuery) => api.get<StoreReviews | Review[]>(API_ENDPOINTS.REVIEW.BY_STORE(storeId), { signal, params }),
    getMyReviews: (params?: PageParams, signal?: AbortSignal) => api.get<Page<Review> | Review[]>(API_ENDPOINTS.REVIEW.MY_REVIEWS, { params, signal }),
    updateReview: async (id: Id, data: Update, files?: readonly Blob[], removedPhotoIds?: readonly Id[]) => api.put<Review>(API_ENDPOINTS.REVIEW.UPDATE(id), await reviewBody(data, files, removedPhotoIds)),
    replyAsOwner: (id: Id, content: string) => api.put<Review>(`/api/reviews/${id}/owner-reply`, { content }),
    deleteReview: (id: Id, expectedVersion?: string | null) => expectedVersion == null ? api.delete<void>(API_ENDPOINTS.REVIEW.DELETE(id))
        : api.delete<void>(API_ENDPOINTS.REVIEW.DELETE(id), { params: { expectedVersion } }),
    getReviewByReservation: (reservationId: Id) => api.get<Review | null>(API_ENDPOINTS.REVIEW.BY_RESERVATION(reservationId)),
    canWriteReview: (reservationId: Id) => api.get<{ canWrite: boolean }>(API_ENDPOINTS.REVIEW.CAN_WRITE(reservationId)),
    setLike: (id: Id, liked: boolean) => api.put<Like>('/api/reviews/' + id + '/like', { liked }),
    listComments: (id: Id, page: number, signal?: AbortSignal) => api.get<Page<Comment>>('/api/reviews/' + id + '/comments', { params: { page }, signal }),
    addComment: (id: Id, data: { clientRequestId: string, content: string }) => api.post<CommentCount & { commentId: number }>('/api/reviews/' + id + '/comments', data),
    deleteComment: (id: Id, commentId: Id) => api.delete<CommentCount>('/api/reviews/' + id + '/comments/' + commentId),
};

export default reviewService;
