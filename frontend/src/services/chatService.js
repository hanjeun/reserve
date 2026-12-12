import api from '../api/axios';
import { invalidateChatImages } from '../utils/chatImageCache';
import { API_ENDPOINTS } from '../constants';
import { normalizeListPage } from '../utils/listResponse';

const messageBody = (content, clientMessageId) => ({ content, clientMessageId });
const directRoom = roomId => `/api/chat/direct/rooms/${roomId}`;

const chatService = {
    search: (keyword, scope, page, signal) => api.post('/api/chat/search', { keyword, scope, page }, { signal }).then(result => {
        if (!result || !Array.isArray(result.conversations) || !Array.isArray(result.messages)
            || typeof result.moreConversations !== 'boolean' || typeof result.moreMessages !== 'boolean')
            throw new Error('채팅 검색 응답을 확인하지 못했어요.');
        return result;
    }),
    getSearchContext: (roomId, messageId, signal) => api.get('/api/chat/search/context', { params: { roomId, messageId }, signal }),
    listConversations: (page = 0, hidden = false) => api.get(
        API_ENDPOINTS.CHAT.CONVERSATIONS, { params: { page, ...(hidden ? { hidden } : {}) } }).then(data => normalizeListPage(data, page)),
    listStoreInbox: (page = 0, hidden = false, replyState) => api.get(API_ENDPOINTS.CHAT.STORE_INBOX,
        { params: { page, ...(hidden ? { hidden } : {}), ...(replyState ? { replyState } : {}) } }).then(data => normalizeListPage(data, page)),
    getSupport: () => api.post(`${API_ENDPOINTS.CHAT.SUPPORT}/open`),
    openDirectProfile: (publicId, signal) => api.post(`/api/chat/direct/profiles/${encodeURIComponent(publicId)}/open`, undefined, { signal }),
    openDirectRoom: roomId => api.post(`${directRoom(roomId)}/open`),
    sendDirect: (roomId, content, clientMessageId, config) => api.post(
        `${directRoom(roomId)}/messages`, messageBody(content, clientMessageId), config),
    sendSupport: (content, clientMessageId, config) => api.post(
        API_ENDPOINTS.CHAT.SUPPORT_SEND, messageBody(content, clientMessageId), config),
    getStore: (storeId) => api.post(`${API_ENDPOINTS.CHAT.STORE(storeId)}/open`),
    sendStore: (storeId, content, clientMessageId, config) => api.post(
        API_ENDPOINTS.CHAT.STORE_SEND(storeId), messageBody(content, clientMessageId), config),
    getStoreInboxRoom: (roomId) => api.post(`${API_ENDPOINTS.CHAT.STORE_INBOX_ROOM(roomId)}/open`),
    getStoreInboxProfile: async (roomId, signal) => {
        const room = await api.get(API_ENDPOINTS.CHAT.STORE_INBOX_ROOM(roomId), { signal });
        if (room?.type !== 'STORE' || room.viewerRole !== 'OWNER' || room.roomId !== roomId) return null;
        return {
            name: room.counterpartName || room.title,
            avatarUrl: room.counterpartProfileImage,
            badges: room.counterpartBadges,
            publicId: room.counterpartPublicProfileId,
        };
    },
    sendStoreInbox: (roomId, content, clientMessageId, config) => api.post(
        API_ENDPOINTS.CHAT.STORE_INBOX_SEND(roomId), messageBody(content, clientMessageId), config),
    listAdminSupportInbox: (page = 0) => api.get(
        API_ENDPOINTS.CHAT.ADMIN_ROOMS, { params: { page } }).then(data => normalizeListPage(data, page)),
    getAdminSupportRoom: (roomId) => api.post(`${API_ENDPOINTS.CHAT.ADMIN_ROOM(roomId)}/open`),
    pollAdminSupportRoom: (roomId, afterId) => api.get(
        API_ENDPOINTS.CHAT.ADMIN_POLL(roomId), { params: { afterId } }),
    sendAdminSupportRoom: (roomId, content, clientMessageId, config) => api.post(
        API_ENDPOINTS.CHAT.ADMIN_REPLY(roomId), messageBody(content, clientMessageId), config),
    retract: async (roomId, messageId, config) => {
        const response = await (config
            ? api.post(`/api/chat/rooms/${roomId}/messages/${messageId}/retract`, undefined, config)
            : api.post(`/api/chat/rooms/${roomId}/messages/${messageId}/retract`));
        invalidateChatImages([messageId]);
        return response;
    },
    hideMessage: async (roomId, messageId, config) => {
        const response = await api.post(`/api/chat/rooms/${roomId}/messages/${messageId}/hide`, undefined, config);
        invalidateChatImages([messageId]);
        return response;
    },
    pollRetractions: (roomId, afterRevision = 0, afterHiddenId = 0) => api.get(`/api/chat/rooms/${roomId}/retractions`,
        { params: { afterRevision, ...(afterHiddenId ? { afterHiddenId } : {}) } }).then(response => {
            invalidateChatImages([...(response?.messages ?? []).map(message => message.id), ...(response?.hiddenMessageIds ?? [])]);
            return response;
        }),
    markAdminSupportRead: (roomId, readThroughId) => readThroughId == null
        ? api.post(API_ENDPOINTS.CHAT.ADMIN_READ(roomId))
        : api.post(API_ENDPOINTS.CHAT.ADMIN_READ(roomId), undefined, { params: { readThroughId } }),
    pollRoom: (roomId, afterId) => api.get(
        API_ENDPOINTS.CHAT.ROOM_MESSAGES(roomId), { params: { afterId } }),
    getHistory: (roomId, beforeId, size = 50) => api.get(
        API_ENDPOINTS.CHAT.ROOM_HISTORY(roomId), { params: { beforeId, size } }),
    markRead: (roomId, viewerRole, readThroughId) => api.post(
        API_ENDPOINTS.CHAT.ROOM_READ(roomId), undefined,
        { params: { viewerRole, ...(readThroughId == null ? {} : { readThroughId }) } }),
    setBlocked: (roomId, viewerRole, blocked) => api.put(
        API_ENDPOINTS.CHAT.ROOM_BLOCK(roomId), undefined, { params: { viewerRole, blocked } }),
    setHidden: (roomId, viewerRole, hidden) => api.put(`/api/chat/rooms/${roomId}/visibility`, undefined,
        { params: { viewerRole, hidden } }),
    leave: (roomId, viewerRole) => api.put(`/api/chat/rooms/${roomId}/leave`, undefined, { params: { viewerRole } }),
    reportConversation: (roomId, viewerRole, report) => api.post(
        API_ENDPOINTS.CHAT.ROOM_REPORTS(roomId), report, { params: { viewerRole } }),
    listReports: (page, status) => api.get(
        API_ENDPOINTS.CHAT.ADMIN_REPORTS, { params: { page, status } }).then(data => normalizeListPage(data, page)),
    getReportContext: (reportId) => api.get(API_ENDPOINTS.CHAT.ADMIN_REPORT_CONTEXT(reportId)),
    reviewReport: (reportId, review) => api.patch(
        API_ENDPOINTS.CHAT.ADMIN_REPORT(reportId), review),
    getUnread: ({ signal } = {}) => api.get(API_ENDPOINTS.CHAT.UNREAD, { params: { split: true }, signal }),
    getReservationNotifications: (before, signal, announcementBefore) => api.get('/api/chat/notifications', { params: { before, announcementBefore }, signal }),
    readReservationNotifications: (ids, announcementIds) => api.post('/api/chat/notifications/read?split=true', { ids, announcementIds }),
    getAnnouncementAudience: (audience, signal) => api.get('/api/admin/chat/announcements/audience', { params: { audience }, signal }),
    publishAnnouncement: (form, signal) => api.post('/api/admin/chat/announcements', form, { signal }),
    getNotificationReservation: (id, signal) => api.get(`/api/chat/notifications/${id}/reservation`, { signal }),
    getImageConfig: () => api.get('/api/chat/images/config'),
    sendReply: (roomId, content, clientMessageId, replyToMessageId, viewerRole, config) => api.post(
        `/api/chat/rooms/${roomId}/replies`, { content, clientMessageId, replyToMessageId, viewerRole }, config),
    sendImage: (roomId, file, content, clientMessageId, config, replyToMessageId) => {
        const form = new FormData();
        form.append('image', file);
        form.append('content', content || '');
        form.append('clientMessageId', clientMessageId);
        if (replyToMessageId) form.append('replyToMessageId', String(replyToMessageId));
        return api.post(`/api/chat/rooms/${roomId}/images`, form, config);
    },
    sendFile: (roomId, file, content, clientMessageId, config, replyToMessageId) => {
        const form = new FormData();
        form.append('file', file);
        form.append('content', content || '');
        form.append('clientMessageId', clientMessageId);
        if (replyToMessageId) form.append('replyToMessageId', String(replyToMessageId));
        return api.post(`/api/chat/rooms/${roomId}/files`, form, config);
    },
    getFile: (url, signal) => api.get(url, { responseType: 'blob', chatAttachmentCache: true, signal }),
    checkAttachmentAccess: (url, signal) => api.head(url, { chatAttachmentCache: true, signal }),
    getImage: (url, signal) => api.get(url, { responseType: 'blob', chatAttachmentCache: true, signal }),
    getSupportIntro: () => api.get(API_ENDPOINTS.CHAT.INTRO_SUPPORT),
    getStoreIntro: (storeId) => api.get(API_ENDPOINTS.CHAT.INTRO_STORE(storeId)),
    previewStoreFaq: (storeId, question) => api.post(`${API_ENDPOINTS.CHAT.INTRO_STORE(storeId)}/ai-preview`, { question }),
    getStoreAiKnowledge: (storeId, signal) => api.get(`${API_ENDPOINTS.CHAT.INTRO_STORE(storeId)}/ai-knowledge`, { signal }),
    saveStoreAiKnowledge: (storeId, body) => api.put(`${API_ENDPOINTS.CHAT.INTRO_STORE(storeId)}/ai-knowledge`, body),
    setStoreAutoReply: (storeId, enabled) => api.put(`${API_ENDPOINTS.CHAT.INTRO_STORE(storeId)}/ai-auto-reply`, { enabled }),
    saveStoreIntro: (storeId, intro) => api.put(API_ENDPOINTS.CHAT.INTRO_STORE(storeId), intro),
    saveSupportIntro: (intro) => api.put(API_ENDPOINTS.CHAT.ADMIN_INTRO, intro),
    /** 고객지원 채팅 사진 올리기 → { url }. 저장은 saveSupportIntro 의 avatarUrl 로. */
    uploadSupportAvatar: (file) => {
        const form = new FormData();
        form.append('image', file);
        return api.post(API_ENDPOINTS.CHAT.ADMIN_INTRO_AVATAR, form, { headers: { 'Content-Type': 'multipart/form-data' } });
    },
};

export default chatService;
