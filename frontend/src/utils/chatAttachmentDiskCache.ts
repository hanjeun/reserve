import { createTransactions } from './localDraftDatabase';

type Owner = string | number | null | undefined;
type Header = {
    key: string;
    memberId: string;
    messageId?: string;
    iv: Uint8Array<ArrayBuffer>;
    contentType: string;
    expiresAt: number;
};
type DiskEntry = Header & { encrypted: Blob };
type AttachmentWrite = {
    memberId: Owner;
    messageId?: string;
    url: string;
    blob: Blob;
    cacheKey?: string | null;
    isCurrent: () => boolean;
};

const STORE = 'attachments';
const DAY_MS = 24 * 60 * 60 * 1000;
const DOCUMENT_TTL_MS = 7 * DAY_MS;
const PHOTO_TTL_MS = 90 * DAY_MS;
const MAX_BYTES = 48 * 1024 * 1024;
const MAX_ENTRIES = 96;
const CLEANUP_KEY = 'reserve:chat:pending-attachment-removals';
const RELOAD_WAIT_MS = 500;
const cleanupInFlight = new Map<string, Promise<void>>();
const pendingOwners = new Set<string>();
const MEMBER_ID = /^[1-9]\d{0,18}$/;
const run = createTransactions('reserve-chat-attachments', 1, request => {
    const store = request.result.createObjectStore(STORE, { keyPath: 'key' });
    store.createIndex('memberId', 'memberId');
    store.createIndex('messageId', 'messageId');
});

const available = () => typeof indexedDB !== 'undefined' && Boolean(globalThis.crypto?.subtle);
const isPhoto = (contentType: string) => contentType?.startsWith('image/');
const attachmentKey = (memberId: string | number, url: string) => JSON.stringify([String(memberId), url.replace('/api/v1/', '/api/')]);
const algorithm = ({ iv, key, contentType }: Header) => ({
    name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(JSON.stringify([key, contentType])),
});

function readPendingOwners() {
    try {
        const saved = JSON.parse(sessionStorage.getItem(CLEANUP_KEY) ?? '[]');
        if (Array.isArray(saved)) {
            for (const id of saved) if (typeof id === 'string' && MEMBER_ID.test(id)) pendingOwners.add(id);
        }
    } catch { /* 저장소가 차단된 탭은 메모리에서 정리를 이어간다. */ }
}

function savePendingOwners() {
    try {
        if (pendingOwners.size) sessionStorage.setItem(CLEANUP_KEY, JSON.stringify([...pendingOwners]));
        else sessionStorage.removeItem(CLEANUP_KEY);
    } catch { /* 세션 저장소 실패가 로그아웃을 막지 않는다. */ }
}

async function importKey(encodedKey: string, usage: 'encrypt' | 'decrypt') {
    const bytes = Uint8Array.from(atob(encodedKey), character => character.charCodeAt(0));
    return crypto.subtle.importKey('raw', bytes, { name: 'AES-GCM', length: 256 }, false, [usage]);
}

export async function readChatAttachmentOnDisk(memberId: Owner, url: string) {
    if (memberId == null || pendingOwners.has(String(memberId)) || !available()) return undefined;
    const key = attachmentKey(memberId, url);
    const result = await run<IDBRequest<DiskEntry | undefined>>(STORE, 'readonly', store => store.get(key)).catch(() => undefined);
    const entry = result?.result;
    if (entry && entry.expiresAt > Date.now() && !pendingOwners.has(String(memberId))) return entry;
    if (entry) void removeEntry(key, entry.expiresAt);
    return undefined;
}

async function removeEntry(key: string, expiresAt: number) {
    await run(STORE, 'readwrite', store => {
        const current = store.get(key);
        current.onsuccess = () => { if (current.result?.expiresAt === expiresAt) store.delete(key); };
    }).catch(() => {});
}

/** 키를 보관하지 않아 브라우저 재시작 후에도 서버가 허용한 첨부만 복호화한다. */
export async function decryptChatAttachment(entry: DiskEntry | undefined, cacheKey: string | null) {
    if (!entry || !cacheKey || entry.expiresAt <= Date.now()) return undefined;
    try {
        const key = await importKey(cacheKey, 'decrypt');
        const bytes = await crypto.subtle.decrypt(algorithm(entry), key, await entry.encrypted.arrayBuffer());
        return new Blob([bytes], { type: entry.contentType });
    } catch {
        void removeEntry(entry.key, entry.expiresAt);
        return undefined;
    }
}

export async function refreshVerifiedChatPhotoOnDisk(entry: DiskEntry, isCurrent: () => boolean) {
    const now = Date.now();
    if (!isPhoto(entry.contentType) || entry.expiresAt <= now || entry.expiresAt >= now + PHOTO_TTL_MS - DAY_MS
        || pendingOwners.has(entry.memberId) || !isCurrent()) return;
    await run(STORE, 'readwrite', store => {
        const record = store.get(entry.key);
        record.onsuccess = () => {
            const saved: DiskEntry | undefined = record.result;
            const renewedAt = Date.now();
            // 권한 확인 중 사라졌거나 교체된 사진의 보관 기간은 갱신하지 않는다.
            if (!isCurrent() || pendingOwners.has(entry.memberId) || !saved || saved.expiresAt <= renewedAt
                || saved.expiresAt !== entry.expiresAt || !entry.iv.every((byte, index) => saved.iv?.[index] === byte)) return;
            store.put({ ...saved, expiresAt: renewedAt + PHOTO_TTL_MS });
        };
    }).catch(() => {});
}

export async function rememberChatAttachmentOnDisk({ memberId, messageId, url, blob, cacheKey, isCurrent }: AttachmentWrite) {
    if (memberId == null || pendingOwners.has(String(memberId)) || !cacheKey || blob.size + 16 > MAX_BYTES || !available()) return;
    try {
        const header: Header = {
            key: attachmentKey(memberId, url), memberId: String(memberId), messageId,
            iv: crypto.getRandomValues(new Uint8Array(12)), contentType: blob.type,
            expiresAt: Date.now() + (isPhoto(blob.type) ? PHOTO_TTL_MS : DOCUMENT_TTL_MS),
        };
        const key = await importKey(cacheKey, 'encrypt');
        const bytes = await crypto.subtle.encrypt(algorithm(header), key, await blob.arrayBuffer());
        const entry: DiskEntry = { ...header, encrypted: new Blob([bytes]) };
        if (!isCurrent()) return;
        await run(STORE, 'readwrite', store => {
            const records: IDBRequest<DiskEntry[]> = store.getAll();
            records.onsuccess = () => {
                if (!isCurrent() || pendingOwners.has(entry.memberId)) return;
                const now = Date.now();
                let bytes = entry.encrypted.size;
                const retained: DiskEntry[] = [];
                for (const record of records.result) {
                    if (record.key === entry.key) continue;
                    if (record.expiresAt <= now) store.delete(record.key);
                    else { retained.push(record); bytes += record.encrypted.size; }
                }
                retained.sort((a, b) => a.expiresAt - b.expiresAt);
                while (retained.length && (retained.length >= MAX_ENTRIES || bytes > MAX_BYTES)) {
                    const oldest = retained.shift()!;
                    bytes -= oldest.encrypted.size;
                    store.delete(oldest.key);
                }
                store.put(entry);
            };
        });
    } catch { /* 저장소 사용이 막혀도 메모리 캐시와 다운로드는 사용할 수 있다. */ }
}

function removeByIndex(indexName: 'memberId' | 'messageId', ids: readonly Owner[]) {
    if (!ids.length) return Promise.resolve();
    if (typeof indexedDB === 'undefined') return Promise.reject(new Error('첨부 임시저장소를 열지 못했어요.'));
    return run(STORE, 'readwrite', store => {
        const index = store.index(indexName);
        for (const id of ids) {
            const request = index.getAllKeys(String(id));
            request.onsuccess = () => { for (const key of request.result) store.delete(key); };
        }
    });
}

export async function readChatAttachmentUsage(memberId: Owner) {
    const owner = String(memberId);
    if (!MEMBER_ID.test(owner) || typeof indexedDB === 'undefined') return null;
    try {
        const request = await run(STORE, 'readonly', store => store.index('memberId').getAll(owner));
        const records: DiskEntry[] = request.result;
        return { count: records.length, bytes: records.reduce((sum, entry) => sum + entry.encrypted.size, 0) };
    } catch { return null; }
}

export function clearMemberChatAttachments(memberId: Owner) {
    if (memberId == null) return Promise.resolve();
    const owner = String(memberId);
    if (!MEMBER_ID.test(owner)) return Promise.resolve();
    const active = cleanupInFlight.get(owner);
    if (active) return active;
    pendingOwners.add(owner);
    savePendingOwners();
    const cleanup = removeByIndex('memberId', [owner]).then(() => {
        pendingOwners.delete(owner);
        savePendingOwners();
    }).catch(() => { /* 완료되지 않은 회원 번호만 다음 시작에 재시도한다. */ }).finally(() => cleanupInFlight.delete(owner));
    cleanupInFlight.set(owner, cleanup);
    return cleanup;
}

export function resumeChatAttachmentCleanup() {
    readPendingOwners();
    return Promise.all([...pendingOwners].map(clearMemberChatAttachments));
}

export function waitForChatAttachmentCleanup(memberId: Owner) {
    let timer: ReturnType<typeof setTimeout>;
    const deadline = new Promise<void>(resolve => { timer = setTimeout(resolve, RELOAD_WAIT_MS); });
    return Promise.race([clearMemberChatAttachments(memberId), deadline]).finally(() => clearTimeout(timer));
}

export const removeChatAttachmentsOnDisk = (messageIds: readonly Owner[]) => removeByIndex('messageId', messageIds).catch(() => {});
