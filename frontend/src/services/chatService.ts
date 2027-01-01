import api from '../api/axios';
import { publicPhotoForm } from '../utils/publicPhotoForm';
import { needsSessionCheck } from '../api/sessionProbe';
import { isCurrentSession } from '../api/sessionScope';
import useAuthStore from '../store/useAuthStore';
import { invalidateChatImages } from '../utils/chatImageCache';
import { API_ENDPOINTS } from '../constants';
import { normalizeListPage } from '../utils/listResponse';
import type { AxiosRequestConfig } from 'axios';
import type { Id, MemberBadges, Page } from './index';
import type { Reservation } from './reservationService';

type SearchHit = {
    type: string; id: number; roomId: number; storeId: number | null; messageId: number | null;
    kind: string; title: string; description: string; imageUrl: string | null; at: string;
};
type SearchResult = {
    conversations: SearchHit[]; messages: SearchHit[]; moreConversations: boolean; moreMessages: boolean; page: number;
};
type Message = {
    id: number; senderRole: string; canRetract: boolean; storeAiReply: boolean; senderName?: string | null;
    senderProfileImage?: string | null; content: string | null; clientMessageId?: string | null;
    replyToMessageId?: number | null; imageUrl?: string | null; imageThumbnailUrl?: string | null;
    imageOriginalFilename?: string | null; imageWidth?: number | null; imageHeight?: number | null;
    fileUrl?: string | null; fileName?: string | null; fileBytes?: number | null; createdAt: string;
    retracted: boolean; expired: boolean; hidden: boolean; retractionRevision?: number | null;
};
type BlockState = { roomId: number; blocked: boolean; blockedByMe: boolean };
type Conversation = BlockState & {
    type: string; storeId?: number | null; storeImageUrl?: string | null; counterpartName?: string | null;
    counterpartBadges?: MemberBadges | null; verifiedBusiness: boolean; counterpartProfileImage?: string | null;
    viewerRole: string;
};
type Preview = { lastMessagePreview: string | null; lastMessageAt: string | null };
type Summary = Conversation & Preview & { storeName?: string | null; unread: number; replyState?: string | null };
type Thread = Conversation & {
    storePublicId?: string | null; title: string; counterpartPublicProfileId?: string | null; canSend: boolean;
    messageRepliesEnabled: boolean; sendDisabledReason?: string | null; hasOlderMessages: boolean;
    nextBeforeId: number | null; messages: Message[];
};
type SupportRoom = Preview & {
    id: number; memberId: number; memberName: string; memberBadges: MemberBadges | null;
    memberEmail: string; memberProfileImage: string | null; adminUnread: number; messageRepliesEnabled: boolean;
};
type History = { messages: Message[]; hasMore: boolean; nextBeforeId: number | null };
type Retractions = {
    messages: Message[]; nextRevision: number; hasMore: boolean;
    hiddenMessageIds: number[]; nextHiddenId: number; hasMoreHidden: boolean;
};
type ReportRequest = { messageId?: Id | null; reason: string; details?: string | null };
type ReportReview = { revision: number; status: string; resolutionNote?: string | null };
type Report = ReportRequest & ReportReview & {
    id: number; roomId: number; storeId?: number | null; storeName?: string | null; reporterMemberId: number;
    reporterRole: string; reviewedByMemberId?: number | null; reviewedAt?: string | null; createdAt: string;
};
type ReportContext = { report: Report; reportedMessage: Message | null; recentMessages: Message[] };
type Unread = { messages: number; notifications: number };

function canReadUnread(epoch: number) {
    const auth = useAuthStore.getState();
    return isCurrentSession(epoch) && auth.sessionRevision === epoch && auth.isLoggedIn && auth.user?.id != null
        && auth.user.termsAgreed !== false && !auth.authRestoring && !auth.isLoggingOut;
}

type Notification = {
    id: number; kind: string; ownerNotice: boolean; storeName: string;
    reservationDate: string; reservationTime: string; createdAt: string; read: boolean;
};
type AnnouncementPhoto = { position: number; url: string; thumbnailUrl: string; width: number; height: number };
type Announcement = { id: number; content: string; createdAt: string; read: boolean; photos: AnnouncementPhoto[] };
type Inbox<T> = { items: T[]; nextBefore: number | null };
type Notifications = Inbox<Notification> & { announcements: Inbox<Announcement> };
type Audience = { enabled: boolean; audience: string; recipients: number };
type ImageConfig = { enabled: boolean; maxBytes: number; documentsEnabled: boolean; maxDocumentBytes: number };
type Attachment = { blob: Blob; cacheKey?: string | null };
type FaqItem = { question: string; answer: string | null };
type IntroWrite = {
    notice?: string | null; greeting?: string | null; displayName?: string | null;
    avatarUrl?: string | null; items: FaqItem[];
};
type Intro = IntroWrite & { configured: boolean; updatedAt: string | null };
type KnowledgeWrite = { revision: string; items: FaqItem[] };
type Knowledge = KnowledgeWrite & { autoReplyEnabled: boolean | null };

const messageBody = (content: string, clientMessageId: string) => ({ content, clientMessageId });
const directRoom = (roomId: Id) => `/api/chat/direct/rooms/${roomId}`;

const chatService = {
    search: (keyword: string, scope: string, page: number, signal?: AbortSignal) => api.post<SearchResult>('/api/chat/search', { keyword, scope, page }, { signal }).then(result => {
        if (!result || !Array.isArray(result.conversations) || !Array.isArray(result.messages)
            || typeof result.moreConversations !== 'boolean' || typeof result.moreMessages !== 'boolean')
            throw new Error('채팅 검색 응답을 확인하지 못했어요.');
        return result;
    }),
    getSearchContext: (roomId: Id, messageId: Id, signal?: AbortSignal) => api.get<Thread>('/api/chat/search/context', { params: { roomId, messageId }, signal }),
    listConversations: (page = 0, hidden = false): Promise<Page<Summary>> => api.get<Page<Summary>>(
        API_ENDPOINTS.CHAT.CONVERSATIONS, { params: { page, ...(hidden ? { hidden } : {}) } }).then(data => normalizeListPage(data, page)),
    listStoreInbox: (page = 0, hidden = false, replyState?: string): Promise<Page<Summary>> => api.get<Page<Summary>>(API_ENDPOINTS.CHAT.STORE_INBOX,
        { params: { page, ...(hidden ? { hidden } : {}), ...(replyState ? { replyState } : {}) } }).then(data => normalizeListPage(data, page)),
    getSupport: () => api.post<Thread>(`${API_ENDPOINTS.CHAT.SUPPORT}/open`),
    openDirectProfile: (publicId: string, signal?: AbortSignal) => api.post<Thread>(`/api/chat/direct/profiles/${encodeURIComponent(publicId)}/open`, undefined, { signal }),
    openDirectRoom: (roomId: Id) => api.post<Thread>(`${directRoom(roomId)}/open`),
    sendDirect: (roomId: Id, content: string, clientMessageId: string, config?: AxiosRequestConfig) => api.post<Message>(
        `${directRoom(roomId)}/messages`, messageBody(content, clientMessageId), config),
    sendSupport: (content: string, clientMessageId: string, config?: AxiosRequestConfig) => api.post<Message>(
        API_ENDPOINTS.CHAT.SUPPORT_SEND, messageBody(content, clientMessageId), config),
    getStore: (storeId: Id) => api.post<Thread>(`${API_ENDPOINTS.CHAT.STORE(storeId)}/open`),
    sendStore: (storeId: Id, content: string, clientMessageId: string, config?: AxiosRequestConfig) => api.post<Message>(
        API_ENDPOINTS.CHAT.STORE_SEND(storeId), messageBody(content, clientMessageId), config),
    getStoreInboxRoom: (roomId: Id) => api.post<Thread>(`${API_ENDPOINTS.CHAT.STORE_INBOX_ROOM(roomId)}/open`),
    getStoreInboxProfile: async (roomId: Id, signal?: AbortSignal) => {
        const room = await api.get<Thread>(API_ENDPOINTS.CHAT.STORE_INBOX_ROOM(roomId), { signal });
        if (room?.type !== 'STORE' || room.viewerRole !== 'OWNER' || room.roomId !== roomId) return null;
        return {
            name: room.counterpartName || room.title,
            avatarUrl: room.counterpartProfileImage,
            badges: room.counterpartBadges,
            publicId: room.counterpartPublicProfileId,
        };
    },
    sendStoreInbox: (roomId: Id, content: string, clientMessageId: string, config?: AxiosRequestConfig) => api.post<Message>(
        API_ENDPOINTS.CHAT.STORE_INBOX_SEND(roomId), messageBody(content, clientMessageId), config),
    listAdminSupportInbox: (page: number = 0): Promise<Page<SupportRoom>> => api.get<Page<SupportRoom>>(
        API_ENDPOINTS.CHAT.ADMIN_ROOMS, { params: { page } }).then(data => normalizeListPage(data, page)),
    getAdminSupportRoom: (roomId: Id) => api.post<Message[]>(`${API_ENDPOINTS.CHAT.ADMIN_ROOM(roomId)}/open`),
    pollAdminSupportRoom: (roomId: Id, afterId: Id) => api.get<Message[]>(
        API_ENDPOINTS.CHAT.ADMIN_POLL(roomId), { params: { afterId } }),
    sendAdminSupportRoom: (roomId: Id, content: string, clientMessageId: string, config?: AxiosRequestConfig) => api.post<Message>(
        API_ENDPOINTS.CHAT.ADMIN_REPLY(roomId), messageBody(content, clientMessageId), config),
    retract: async (roomId: Id, messageId: Id, config?: AxiosRequestConfig) => {
        const response = await (config
            ? api.post<Message>(`/api/chat/rooms/${roomId}/messages/${messageId}/retract`, undefined, config)
            : api.post<Message>(`/api/chat/rooms/${roomId}/messages/${messageId}/retract`));
        invalidateChatImages([messageId]);
        return response;
    },
    hideMessage: async (roomId: Id, messageId: Id, config?: AxiosRequestConfig) => {
        const response = await api.post<Message>(`/api/chat/rooms/${roomId}/messages/${messageId}/hide`, undefined, config);
        invalidateChatImages([messageId]);
        return response;
    },
    pollRetractions: (roomId: Id, afterRevision = 0, afterHiddenId = 0) => api.get<Retractions>(`/api/chat/rooms/${roomId}/retractions`,
        { params: { afterRevision, ...(afterHiddenId ? { afterHiddenId } : {}) } }).then(response => {
            invalidateChatImages([...(response?.messages ?? []).map(message => message.id), ...(response?.hiddenMessageIds ?? [])]);
            return response;
        }),
    markAdminSupportRead: (roomId: Id, readThroughId?: Id | null) => readThroughId == null
        ? api.post<boolean>(API_ENDPOINTS.CHAT.ADMIN_READ(roomId))
        : api.post<boolean>(API_ENDPOINTS.CHAT.ADMIN_READ(roomId), undefined, { params: { readThroughId } }),
    pollRoom: (roomId: Id, afterId: Id) => api.get<Message[]>(
        API_ENDPOINTS.CHAT.ROOM_MESSAGES(roomId), { params: { afterId } }),
    getHistory: (roomId: Id, beforeId: Id, size = 50) => api.get<History>(
        API_ENDPOINTS.CHAT.ROOM_HISTORY(roomId), { params: { beforeId, size } }),
    markRead: (roomId: Id, viewerRole: string, readThroughId?: Id | null) => api.post<{ read: boolean }>(
        API_ENDPOINTS.CHAT.ROOM_READ(roomId), undefined,
        { params: { viewerRole, ...(readThroughId == null ? {} : { readThroughId }) } }),
    setBlocked: (roomId: Id, viewerRole: string, blocked: boolean) => api.put<BlockState>(
        API_ENDPOINTS.CHAT.ROOM_BLOCK(roomId), undefined, { params: { viewerRole, blocked } }),
    setHidden: (roomId: Id, viewerRole: string, hidden: boolean) => api.put<void>(`/api/chat/rooms/${roomId}/visibility`, undefined,
        { params: { viewerRole, hidden } }),
    leave: (roomId: Id, viewerRole: string) => api.put<void>(`/api/chat/rooms/${roomId}/leave`, undefined, { params: { viewerRole } }),
    clearMessages: (roomId: Id, viewerRole: string) => api.delete<void>(`/api/chat/rooms/${roomId}/messages`, { params: { viewerRole } }),
    reportConversation: (roomId: Id, viewerRole: string, report: ReportRequest) => api.post<Report>(
        API_ENDPOINTS.CHAT.ROOM_REPORTS(roomId), report, { params: { viewerRole } }),
    listReports: (page: number, status?: string | null): Promise<Page<Report>> => api.get<Page<Report>>(
        API_ENDPOINTS.CHAT.ADMIN_REPORTS, { params: { page, status } }).then(data => normalizeListPage(data, page)),
    getReportContext: (reportId: Id) => api.get<ReportContext>(API_ENDPOINTS.CHAT.ADMIN_REPORT_CONTEXT(reportId)),
    reviewReport: (reportId: Id, review: ReportReview) => api.patch<Report>(
        API_ENDPOINTS.CHAT.ADMIN_REPORT(reportId), review),
    getUnread: async ({ signal }: { signal?: AbortSignal } = {}): Promise<Unread> => {
        signal?.throwIfAborted();
        const { sessionRevision, checkAuth } = useAuthStore.getState();
        if (!canReadUnread(sessionRevision)) return { messages: 0, notifications: 0 };
        if (needsSessionCheck(sessionRevision)) {
            await checkAuth(false, { rethrowTransient: true, timeout: 8000 });
            signal?.throwIfAborted();
            if (!canReadUnread(sessionRevision) || needsSessionCheck(sessionRevision)) return { messages: 0, notifications: 0 };
        }
        return api.get<Unread>(API_ENDPOINTS.CHAT.UNREAD, { params: { split: true }, signal });
    },
    getReservationNotifications: (before?: Id | null, signal?: AbortSignal, announcementBefore?: Id | null) => api.get<Notifications>('/api/chat/notifications', { params: { before, announcementBefore }, signal }),
    readReservationNotifications: (ids: readonly Id[], announcementIds?: readonly Id[]) => api.post<{ changed: number, unread: number }>('/api/chat/notifications/read?split=true', { ids, announcementIds }),
    getAnnouncementAudience: (audience: string, signal?: AbortSignal) => api.get<Audience>('/api/admin/chat/announcements/audience', { params: { audience }, signal }),
    publishAnnouncement: (form: FormData, signal?: AbortSignal) => api.post<{ id: number, recipients: number }>('/api/admin/chat/announcements', form, { signal }),
    getNotificationReservation: (id: Id, signal?: AbortSignal) => api.get<Reservation>(`/api/chat/notifications/${id}/reservation`, { signal }),
    getImageConfig: () => api.get<ImageConfig>('/api/chat/images/config'),
    sendReply: (roomId: Id, content: string, clientMessageId: string, replyToMessageId: Id, viewerRole: string, config?: AxiosRequestConfig) => api.post<Message>(
        `/api/chat/rooms/${roomId}/replies`, { content, clientMessageId, replyToMessageId, viewerRole }, config),
    sendImage: (roomId: Id, file: Blob, content: string | null, clientMessageId: string, config?: AxiosRequestConfig, replyToMessageId?: Id | null) => {
        const form = new FormData();
        form.append('image', file);
        form.append('content', content || '');
        form.append('clientMessageId', clientMessageId);
        if (replyToMessageId) form.append('replyToMessageId', String(replyToMessageId));
        return api.post<Message>(`/api/chat/rooms/${roomId}/images`, form, config);
    },
    sendFile: (roomId: Id, file: Blob, content: string | null, clientMessageId: string, config?: AxiosRequestConfig, replyToMessageId?: Id | null) => {
        const form = new FormData();
        form.append('file', file);
        form.append('content', content || '');
        form.append('clientMessageId', clientMessageId);
        if (replyToMessageId) form.append('replyToMessageId', String(replyToMessageId));
        return api.post<Message>(`/api/chat/rooms/${roomId}/files`, form, config);
    },
    getFile: (url: string, signal?: AbortSignal) => api.get<Attachment>(url, { responseType: 'blob', chatAttachmentCache: true, signal }),
    checkAttachmentAccess: (url: string, signal?: AbortSignal) => api.head<string | null>(url, { chatAttachmentCache: true, signal }),
    getImage: (url: string, signal?: AbortSignal) => api.get<Attachment>(url, { responseType: 'blob', chatAttachmentCache: true, signal }),
    getSupportIntro: () => api.get<Intro>(API_ENDPOINTS.CHAT.INTRO_SUPPORT),
    getStoreIntro: (storeId: Id) => api.get<Intro>(API_ENDPOINTS.CHAT.INTRO_STORE(storeId)),
    previewStoreFaq: (storeId: Id, question: string) => api.post<FaqItem & { sourceUrl: string | null }>(`${API_ENDPOINTS.CHAT.INTRO_STORE(storeId)}/ai-preview`, { question }),
    getStoreAiKnowledge: (storeId: Id, signal?: AbortSignal) => api.get<Knowledge>(`${API_ENDPOINTS.CHAT.INTRO_STORE(storeId)}/ai-knowledge`, { signal }),
    saveStoreAiKnowledge: (storeId: Id, body: KnowledgeWrite) => api.put<Knowledge>(`${API_ENDPOINTS.CHAT.INTRO_STORE(storeId)}/ai-knowledge`, body),
    setStoreAutoReply: (storeId: Id, enabled: boolean) => api.put<Knowledge>(`${API_ENDPOINTS.CHAT.INTRO_STORE(storeId)}/ai-auto-reply`, { enabled }),
    saveStoreIntro: (storeId: Id, intro: IntroWrite) => api.put<Intro>(API_ENDPOINTS.CHAT.INTRO_STORE(storeId), intro),
    saveSupportIntro: (intro: IntroWrite) => api.put<Intro>(API_ENDPOINTS.CHAT.ADMIN_INTRO, intro),
    /** 고객지원 채팅 사진 올리기 → { url }. 저장은 saveSupportIntro 의 avatarUrl 로. */
    uploadSupportAvatar: async (file: Blob) => {
        const form = new FormData();
        form.append('image', file);
        return api.post<{ url: string }>(API_ENDPOINTS.CHAT.ADMIN_INTRO_AVATAR, await publicPhotoForm(form), { headers: { 'Content-Type': 'multipart/form-data' } });
    },
};

export default chatService;
