import api from '../api/axios';
import type { Id, Page, PageParams } from './index';
import type { FeedImage, Post, Profile, Report, ReportRequest, ReportReview, VisibilityRequest } from './feedService';
import type { PromotionDetail } from './benefitService';

type InteractionConfiguration = {
    enabled: boolean; commentMaxLength: number; maxReplyDepth: number; newsEnabled: boolean; commentPhotosEnabled: boolean;
    maxImages: number; maxImageBytes: number; notificationsEnabled: boolean; commentLikesEnabled: boolean;
};
export type InteractionStatus = { type: string; targetId: number; liked: boolean; likeCount: number; commentCount: number };
type LikedItem = {
    id: number; type: string; targetId: number; likedAt: string; available: boolean;
    post?: Post | null; news?: PromotionDetail | null; comment?: Comment | null;
};
export type Comment = {
    id: number; postId: number; parentId: number | null; content: string; author: Profile; state: string; mine: boolean;
    revision: number; replyCount: number; createdAt: string; updatedAt: string; images: FeedImage[];
    liked: boolean; likeCount: number; publicId: string; postPublicId: string;
    replyMention?: { nickname: string; profilePublicId: string } | null;
};
type CommentWrite = {
    content: string; parentId?: Id | null; revision?: number; clientRequestId?: string;
    mediaIds?: readonly Id[]; replyToId?: Id | null;
};
type Notification = {
    id: number; kind: string; postId: number; commentId: number; actor: Profile; read: boolean; createdAt: string;
    postPublicId: string; commentPublicId: string;
};
type CommentReport = Omit<Report, 'postState' | 'post' | 'postRevision'> & { commentId: number; comment: Comment | null };

const read = <T>(url: string, params: PageParams | undefined, signal?: AbortSignal) => api.get<T>(url, { params, signal, skipAuthRefresh: true });
export default {
    config: (signal?: AbortSignal) => read<InteractionConfiguration>('/api/feed/interactions/config', undefined, signal),
    status: (type: string, id: Id, signal?: AbortSignal) => read<InteractionStatus>(`/api/feed/likes/${type}/${id}`, undefined, signal),
    setLike: (type: string, id: Id, liked: boolean) => api.put<InteractionStatus>(`/api/feed/likes/${type}/${id}`, { liked }),
    mine: (params: PageParams & { type?: string }, signal?: AbortSignal) => api.get<Page<LikedItem>>('/api/feed/me/likes', { params, signal }),
    comments: (id: Id, params: PageParams, signal?: AbortSignal) => read<Page<Comment>>(`/api/feed/posts/${id}/comments`, params, signal),
    replies: (id: Id, params: PageParams, signal?: AbortSignal) => read<Page<Comment>>(`/api/feed/comments/${id}/replies`, params, signal),
    comment: (id: Id, signal?: AbortSignal) => read<Comment>(`/api/feed/comments/${id}`, undefined, signal),
    notifications: (params: PageParams & { unread?: boolean }, signal?: AbortSignal) => api.get<Page<Notification>>('/api/feed/notifications', { params, signal }),
    notificationCount: (signal?: AbortSignal) => api.get<{ unread: number }>('/api/feed/notifications/count', { signal }),
    readNotification: (id: Id) => api.put<void>(`/api/feed/notifications/${id}/read`),
    readAllNotifications: () => api.put<void>('/api/feed/notifications/read-all'),
    createComment: (id: Id, values: CommentWrite) => api.post<Comment>(`/api/feed/posts/${id}/comments`, values),
    editComment: (id: Id, values: CommentWrite) => api.put<Comment>(`/api/feed/comments/${id}`, values),
    deleteComment: (id: Id) => api.delete<void>(`/api/feed/comments/${id}`),
    reportComment: (id: Id, values: ReportRequest) => api.post<void>(`/api/feed/comments/${id}/reports`, values),
    reports: (params: PageParams & { status?: string }, signal?: AbortSignal) => api.get<Page<CommentReport>>('/api/admin/feed/comment-reports', { params, signal }),
    report: (id: Id, signal?: AbortSignal) => api.get<CommentReport>(`/api/admin/feed/comment-reports/${id}`, { signal }),
    currentComment: (id: Id, signal?: AbortSignal) => api.get<Comment>(`/api/admin/feed/comments/${id}`, { signal }),
    reviewReport: (id: Id, values: ReportReview) => api.patch<CommentReport>(`/api/admin/feed/comment-reports/${id}`, values),
    visibility: (id: Id, values: VisibilityRequest) => api.patch<Comment>(`/api/admin/feed/comments/${id}/visibility`, values),
};
