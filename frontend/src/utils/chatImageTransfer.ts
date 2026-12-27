import chatService from '../services/chatService';
import { chatParticipantDocumentId, chatParticipantImageId } from './chatImageCache';
import { CHAT_DOCUMENT_MAX_BYTES } from './chatAttachments';

const IMAGE_EXTENSIONS: Readonly<Record<string, string>> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' };
const REPORT_IMAGE_PATH = /^\/api\/(?:v1\/)?admin\/chat\/reports\/[1-9]\d*\/images\/[1-9]\d*$/;
const ANNOUNCEMENT_IMAGE_PATH = /^\/api\/(?:v1\/)?chat\/notifications\/announcements\/[1-9]\d*\/photos\/[0-2](?:\/thumbnail)?$/;
const REPORT_DOCUMENT_PATH = /^\/api\/(?:v1\/)?admin\/chat\/reports\/[1-9]\d*\/files\/[1-9]\d*$/;
export const isChatDocumentPath = (url: unknown): url is string => typeof url === 'string'
    && Boolean(chatParticipantDocumentId(url) || REPORT_DOCUMENT_PATH.test(url));
export const isAnnouncementImagePath = (url: unknown): url is string => typeof url === 'string' && ANNOUNCEMENT_IMAGE_PATH.test(url);

function downloadFilename(originalFilename: string | null | undefined, contentType: string, messageId: string) {
    const extension = IMAGE_EXTENSIONS[contentType];
    const fallback = `reserve-chat-photo-${messageId}.${extension}`;
    if (typeof originalFilename !== 'string') return fallback;
    let name = originalFilename.split(/[\\/]/).pop()!
        .replace(/[\p{Cc}\p{Cs}\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu, '')
        .replace(/[<>:"|?*]/g, '_').trim().replace(/[. ]+$/, '');
    let suffix = `.${extension}`;
    const dot = name.lastIndexOf('.');
    if (dot >= 0) {
        const declaredExtension = name.slice(dot + 1).toLowerCase();
        if (declaredExtension === extension || (contentType === 'image/jpeg' && declaredExtension === 'jpeg')) suffix = name.slice(dot);
        name = name.slice(0, dot);
    }
    name = name.replace(/^\.+/, '').trim();
    if (!name) return fallback;
    if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i.test(name)) name = `_${name}`;
    let base = '';
    let bytes = 0;
    for (const char of name) {
        const codePoint = char.codePointAt(0)!;
        const size = codePoint <= 0x7f ? 1 : codePoint <= 0x7ff ? 2 : codePoint <= 0xffff ? 3 : 4;
        if (bytes + size > 255 - suffix.length) break;
        bytes += size;
        base += char;
    }
    return base + suffix;
}

/* 미리보기·다운로드 모두 참가자·증거 권한을 확인하는 사진 경로를 사용한다. */
export async function assertChatAttachmentAccess(url: string, signal: AbortSignal) {
    if (!chatParticipantImageId(url) && !chatParticipantDocumentId(url)) throw new Error('첨부 파일 주소를 확인할 수 없어요.');
    return chatService.checkAttachmentAccess(url, signal);
}

export async function getChatImageAttachment(url: string, signal?: AbortSignal) {
    if (typeof url !== 'string' || !chatParticipantImageId(url) && !REPORT_IMAGE_PATH.test(url) && !isAnnouncementImagePath(url)) {
        throw Object.assign(new Error('사진 주소를 확인할 수 없어요.'), { code: 'CHAT_IMAGE_INVALID' });
    }
    const attachment = await chatService.getImage(url, signal);
    const blob = attachment?.blob;
    const limit = url.endsWith('/thumbnail') ? 512 * 1024 : 8 * 1024 * 1024;
    if (!(blob instanceof Blob) || !Object.hasOwn(IMAGE_EXTENSIONS, blob.type) || blob.size === 0 || blob.size > limit) {
        throw Object.assign(new Error('사진 응답 형식이 올바르지 않아요.'), { code: 'CHAT_IMAGE_INVALID' });
    }
    return attachment;
}

export async function getChatDocumentAttachment(url: string, signal: AbortSignal) {
    if (!isChatDocumentPath(url)) throw new Error('첨부 파일 주소를 확인할 수 없어요.');
    const attachment = await chatService.getFile(url, signal);
    const blob = attachment?.blob;
    if (!(blob instanceof Blob) || blob.type !== 'application/octet-stream' || !blob.size || blob.size > CHAT_DOCUMENT_MAX_BYTES) {
        throw new Error('첨부 파일 응답을 확인할 수 없어요.');
    }
    return attachment;
}

export const getChatImageBlob = async (url: string, signal?: AbortSignal) => (await getChatImageAttachment(url, signal)).blob;

export async function downloadChatImage(url: string, signal: AbortSignal, isCurrent: () => boolean,
    originalFilename?: string | null, read: (url: string, signal: AbortSignal, isCurrent: () => boolean) => Promise<Blob> = getChatImageBlob) {
    if (signal.aborted || !isCurrent()) return;
    const blob = await read(url, signal, isCurrent);
    if (signal.aborted || !isCurrent()) return;
    saveChatBlob(blob, downloadFilename(originalFilename, blob.type, url.split('/').pop()!));
}

export function saveChatBlob(blob: Blob, filename: string) {
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = filename;
    try {
        document.body.append(link);
        link.click();
    } finally {
        link.remove();
        // 브라우저가 Blob을 사용한 뒤 임시 URL을 해제한다.
        setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    }
}
