import api from '../api/axios';
import { publicPhotoForm } from '../utils/publicPhotoForm';
import type { Id, MemberBadges, Page, PageParams } from './index';
import type { Comment, InteractionStatus } from './feedInteractionService';
import type { Review, ReviewPhoto } from './reviewService';
import type { Region } from './storeService';

export type FeedConfiguration = {
    enabled: boolean; imageEnabled: boolean; maxImages: number; maxImageBytes: number; deleteGraceDays: number;
};
type Visibility = 'PUBLIC' | 'MEMBERS' | 'PRIVATE';
type Activity = 'posts' | 'comments' | 'stores' | 'reviews';
type ProfileSettings = {
    nickname: string; bio?: string | null; useAccountAvatar?: boolean; avatarSource?: 'ACCOUNT' | 'CUSTOM' | 'NONE';
    visibility?: Visibility; activityVisibility?: Record<Activity, Visibility>; acceptsDirectMessages?: boolean;
};
type ProfileWrite = ProfileSettings & { resetPhoto?: boolean; expectedVersion?: string };
export type Profile = ProfileSettings & {
    publicId: string; avatarUrl?: string | null; activityAvailable?: boolean; mine?: boolean;
    badges?: MemberBadges | null; activityAccess?: Record<Activity, boolean>; canMessage?: boolean; editVersion?: string | null;
};
type ProfileStore = {
    id: number; publicId: string; name: string; category: string; mainImageUrl?: string | null; verifiedBusiness: boolean;
    squareListImage: boolean; description?: string | null; rating?: number | null; reviewCount?: number;
    mainImageWidth?: number | null; mainImageHeight?: number | null;
};
type ProfileComment = Pick<Comment, 'postPublicId' | 'content' | 'createdAt' | 'replyMention'> & {
    commentPublicId: string; comment: Comment;
};
type ProfileReview = {
    id: number; storePublicId: string; storeName: string; rating: number; title: string;
    content: string; photos: ReviewPhoto[]; createdAt: string; review: Review;
};
export type FeedImage = { id: number; url: string; width: number; height: number };
type StoreLink = {
    id: number; name: string; reservationEnabled: boolean; waitingEnabled: boolean; publicId: string; verifiedBusiness: boolean;
};
type NewsLink = {
    id: number; title: string; newsType: string; startsAt: string | null; endsAt: string | null;
    conditions: string | null; periodStatus: string; feedEnabled: boolean; revision: number;
};
export type Post = {
    id: number; publicId: string; content: string | null; region: string | null; createdAt: string; updatedAt: string;
    revision: number; state: string; mine: boolean; author: Profile; images: FeedImage[]; store?: StoreLink | null;
    promotion?: Pick<NewsLink, 'id' | 'title' | 'periodStatus'> | null; news?: NewsLink | null;
    interactionStatus?: InteractionStatus | null;
};
type PostQuery = PageParams & { region?: string; favoriteOnly?: boolean; sort?: string };
type PostWrite = {
    content?: string | null; region?: string | null; storeId?: Id | null; promotionId?: Id | null;
    mediaIds?: readonly Id[]; draft: boolean; revision?: number | null; clientRequestId?: string;
};
export type ReportRequest = { reason: string; detail?: string | null };
export type ReportReview = { status: string; hold: boolean; note?: string | null; revision: number };
export type VisibilityRequest = { hidden: boolean; reason: string; revision: number };
export type Report = ReportRequest & ReportReview & {
    id: number; postId: number; createdAt: string; postState: string;
    post?: Post | null; postRevision?: number | null;
};
type Audit = {
    id: number; actorId: number; action: string; postId: number | null; reportId: number | null;
    reason: string | null; createdAt: string; promotionId: number | null;
};

const publicRead = <T>(url: string, params: PostQuery & { store?: string } | undefined, signal?: AbortSignal) => api.get<T>(url, { params, signal, skipAuthRefresh: true });

export default {
    config: (signal?: AbortSignal) => publicRead<FeedConfiguration>('/api/feed/config', undefined, signal),
    regions: (signal?: AbortSignal) => publicRead<Region[]>('/api/feed/regions', undefined, signal),
    list: (params: PostQuery, signal?: AbortSignal) => params?.favoriteOnly ? api.get<Page<Post>>('/api/feed/posts', { params, signal }) : publicRead<Page<Post>>('/api/feed/posts', params, signal),
    detail: (id: Id, signal?: AbortSignal) => publicRead<Post>(`/api/feed/posts/${id}`, undefined, signal),
    author: (id: string, signal?: AbortSignal) => publicRead<Profile>(`/api/profiles/${encodeURIComponent(id)}`, undefined, signal),
    favoriteProfiles: (page: number, signal?: AbortSignal) => api.get<Page<Profile>>('/api/feed/me/profile-favorites', { params: { page }, signal }),
    profileFavorite: (id: string, signal?: AbortSignal) => api.get<boolean>(`/api/feed/me/profile-favorites/${encodeURIComponent(id)}`, { signal }),
    setProfileFavorite: (id: string, liked: boolean, signal?: AbortSignal) => api.put<boolean>(`/api/feed/me/profile-favorites/${encodeURIComponent(id)}`, { liked }, { signal }),
    authorPosts: (id: string, params: PageParams, signal?: AbortSignal) => publicRead<Page<Post>>(`/api/profiles/${encodeURIComponent(id)}/posts`, params, signal),
    authorComments: (id: string, params: PageParams, signal?: AbortSignal) => publicRead<Page<ProfileComment>>(`/api/profiles/${encodeURIComponent(id)}/comments`, params, signal),
    authorStores: (id: string, params: PageParams & { store?: string }, signal?: AbortSignal) => publicRead<Page<ProfileStore>>(`/api/profiles/${encodeURIComponent(id)}/stores`, params, signal),
    authorReviews: (id: string, params: PageParams, signal?: AbortSignal) => publicRead<Page<ProfileReview>>(`/api/profiles/${encodeURIComponent(id)}/reviews`, params, signal),
    myProfile: (signal?: AbortSignal) => api.get<Profile>('/api/feed/me/profile', { signal }),
    saveProfile: async (values: ProfileWrite, image?: Blob | null) => {
        if (!image) return api.put<Profile>('/api/feed/me/profile', values);
        const body = new FormData();
        body.append('profile', new Blob([JSON.stringify(values)], { type: 'application/json' }));
        body.append('image', image);
        return api.put<Profile>('/api/feed/me/profile', await publicPhotoForm(body));
    },
    uploadProfileAvatar: async (file: Blob) => {
        const form = new FormData();
        form.append('image', file);
        return api.put<Profile>('/api/feed/me/profile/avatar', await publicPhotoForm(form));
    },
    deleteProfileAvatar: () => api.delete<Profile>('/api/feed/me/profile/avatar'),
    myPosts: (params: PageParams & { drafts?: boolean }, signal?: AbortSignal) => api.get<Page<Post>>('/api/feed/me/posts', { params, signal }),
    upload: async (file: Blob) => {
        const form = new FormData();
        form.append('file', file);
        return api.post<FeedImage>('/api/feed/media', await publicPhotoForm(form));
    },
    create: (values: PostWrite) => api.post<Post>('/api/feed/posts', values),
    update: (id: Id, values: PostWrite) => api.put<Post>(`/api/feed/posts/${id}`, values),
    remove: (id: Id, draftRevision?: number | null) => api.delete<void>(`/api/feed/posts/${id}`, { params: { draftRevision } }),
    removeReviewedPost: (id: Id, expectedRevision: number) => api.delete<void>(`/api/feed/posts/${id}`, { params: { expectedRevision } }),
    report: (id: Id, values: ReportRequest) => api.post<void>(`/api/feed/posts/${id}/reports`, values),
    reports: (params: PageParams & { status?: string }, signal?: AbortSignal) => api.get<Page<Report>>('/api/admin/feed/reports', { params, signal }),
    reportDetail: (id: Id, signal?: AbortSignal) => api.get<Report>(`/api/admin/feed/reports/${id}`, { signal }),
    audit: (params: PageParams & { action?: string }, signal?: AbortSignal) => api.get<Page<Audit>>('/api/admin/feed/audit', { params, signal }),
    updateReport: (id: Id, values: ReportReview) => api.patch<Report>(`/api/admin/feed/reports/${id}`, values),
    visibility: (id: Id, values: VisibilityRequest) => api.patch<Post>(`/api/admin/feed/posts/${id}/visibility`, values),
    newsVisibility: (id: Id, values: VisibilityRequest) => api.patch<Post>(`/api/admin/promotions/${id}/visibility`, values),
};
