import { currentSession } from '../api/sessionScope';
import { removeChatAttachmentsOnDisk } from './chatAttachmentDiskCache';

type ImageScope = ReturnType<typeof chatImageCacheScope>;
type CacheEntry = { blob: Blob; expiresAt: number; messageId?: string };

const MAX_BYTES = 16 * 1024 * 1024;
const MAX_ENTRIES = 24;
const TTL_MS = 10 * 60 * 1000;
const MAX_TRACKED_IMAGES = 128;
const entries = new Map<string, CacheEntry>();
const versions = new Map<string | undefined, number>();
let bytes = 0;
let generation = 0;
let nextVersion = 0;
let epoch = -1;
let timer: ReturnType<typeof setTimeout> | undefined;

export const chatParticipantImageId = (url: unknown) => typeof url === 'string'
    ? /^\/api\/(?:v1\/)?chat\/images\/([1-9]\d*)(?:\/thumbnail)?$/.exec(url)?.[1] : undefined;
export const chatParticipantDocumentId = (url: unknown) => typeof url === 'string'
    ? /^\/api\/(?:v1\/)?chat\/files\/([1-9]\d*)$/.exec(url)?.[1] : undefined;

export const chatAttachmentCacheKey = (url: string, roomScope: string, scope: ImageScope) =>
    JSON.stringify([scope.epoch, scope.generation, scope.version, roomScope, url.replace('/api/v1/', '/api/')]);

export function clearChatImageCache() {
    clearTimeout(timer);
    entries.clear();
    versions.clear();
    bytes = 0;
    generation += 1;
}

function expire() {
    const now = Date.now();
    for (const [key, entry] of entries) {
        if (entry.expiresAt <= now) { entries.delete(key); bytes -= entry.blob.size; }
    }
    clearTimeout(timer);
    if (entries.size) timer = setTimeout(expire, Math.max(1, Math.min(...Array.from(entries.values(), entry => entry.expiresAt)) - now));
}

export function chatImageCacheScope(url?: string) {
    const session = currentSession();
    if (epoch !== session.epoch) {
        clearChatImageCache();
        epoch = session.epoch;
        session.signal.addEventListener('abort', clearChatImageCache, { once: true });
    }
    const messageId = chatParticipantImageId(url) ?? chatParticipantDocumentId(url);
    let version = 0;
    if (messageId) {
        version = versions.get(messageId) ?? ++nextVersion;
        versions.delete(messageId);
        if (versions.size >= MAX_TRACKED_IMAGES) versions.delete(versions.keys().next().value);
        versions.set(messageId, version);
    }
    return { ...session, generation, messageId, version };
}

export const isChatImageScopeCurrent = (scope: ImageScope) => !scope.signal.aborted && scope.generation === generation
    && scope.version === (versions.get(scope.messageId) ?? 0);

export function invalidateChatImages(messageIds: readonly (string | number | null | undefined)[]) {
    const ids = new Set<string | undefined>(messageIds.filter(id => id != null).map(String));
    if (!ids.size) return;
    for (const id of ids) versions.delete(id);
    for (const [key, entry] of entries) {
        if (ids.has(entry.messageId)) { bytes -= entry.blob.size; entries.delete(key); }
    }
    void removeChatAttachmentsOnDisk([...ids]);
    expire();
}

export function cachedChatImage(key: string) {
    expire();
    const entry = entries.get(key);
    if (entry) { entries.delete(key); entries.set(key, entry); }
    return entry?.blob;
}

export function forgetCachedChatImage(key: string) {
    const previous = entries.get(key);
    if (previous) { bytes -= previous.blob.size; entries.delete(key); }
    expire();
}

export function rememberChatImage(key: string, blob: Blob, scope: ImageScope) {
    if (!isChatImageScopeCurrent(scope) || blob.size > MAX_BYTES) return;
    expire();
    const previous = entries.get(key);
    if (previous) { bytes -= previous.blob.size; entries.delete(key); }
    while (entries.size && (bytes + blob.size > MAX_BYTES || entries.size >= MAX_ENTRIES)) {
        const oldest = entries.keys().next().value!;
        bytes -= entries.get(oldest)!.blob.size;
        entries.delete(oldest);
    }
    entries.set(key, { blob, expiresAt: Date.now() + TTL_MS, messageId: scope.messageId });
    bytes += blob.size;
    expire();
}
