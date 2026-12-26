import { assertChatAttachmentAccess, getChatDocumentAttachment, getChatImageAttachment } from './chatImageTransfer';
import { decryptChatAttachment, readChatAttachmentOnDisk, refreshVerifiedChatPhotoOnDisk,
    rememberChatAttachmentOnDisk } from './chatAttachmentDiskCache';
import { cachedChatImage, chatAttachmentCacheKey, chatImageCacheScope, chatParticipantDocumentId, chatParticipantImageId,
    forgetCachedChatImage, invalidateChatImages, isChatImageScopeCurrent, rememberChatImage } from './chatImageCache';
import useAuthStore from '../store/useAuthStore';

const MAX_ACTIVE = 2;
const MAX_QUEUED = 32;
const THREAD_THUMBNAIL_ACCESS_MS = 5_000;
type AttachmentRequest = {
    url: string;
    scope: ReturnType<typeof chatImageCacheScope>;
    signal: AbortSignal;
    memberId?: string | number | null;
} & ({ reusable: true; key: string } | { reusable: false; key: symbol });
type Reader = {
    signal: AbortSignal;
    isCurrent: () => boolean;
    resolve: (blob: Blob) => void;
    reject: (reason: unknown) => void;
    cancel: () => void;
};
type Flight = AttachmentRequest & { controller: AbortController; readers: Set<Reader> };
type GetAttachment = (url: string, signal: AbortSignal) => Promise<{ blob: Blob; cacheKey?: string | null }>;
const queue: Flight[] = [];
const flights = new Map<string | symbol, Flight>();
let active = 0;
const aborted = () => new DOMException('첨부 파일 요청을 중단했어요.', 'AbortError');
const current = (job: Flight) => !job.signal.aborted && (!job.reusable || isChatImageScopeCurrent(job.scope))
    && [...job.readers].some(reader => !reader.signal.aborted && reader.isCurrent());

function drain() {
    while (active < MAX_ACTIVE && queue.length) start(queue.shift()!);
}
function remove(job: Flight) { if (flights.get(job.key) === job) flights.delete(job.key); }
function finish(job: Flight, result: { blob: Blob } | { error: unknown }) {
    remove(job);
    for (const reader of job.readers) {
        reader.signal.removeEventListener('abort', reader.cancel);
        if (reader.signal.aborted || !reader.isCurrent() || job.scope.signal.aborted) reader.reject(aborted());
        else if ('error' in result) reader.reject(result.error);
        else if (job.reusable && !isChatImageScopeCurrent(job.scope)) reader.reject(aborted());
        else reader.resolve(result.blob);
    }
    job.readers.clear();
}
function abandon(job: Flight) {
    if (job.readers.size) return;
    job.controller.abort();
    remove(job);
    const index = queue.indexOf(job);
    if (index !== -1) queue.splice(index, 1);
}
function responseStatus(error: unknown) {
    const failure = error as { status?: unknown; response?: { status?: unknown } } | null;
    const status = failure?.status ?? failure?.response?.status;
    return typeof status === 'number' ? status : undefined;
}

async function readVerifiedAttachment({ url, key, scope, signal, reusable, memberId }: AttachmentRequest,
    isCurrent: () => boolean, getAttachment: GetAttachment) {
    try {
        if (!isCurrent()) throw aborted();
        const cached = reusable && cachedChatImage(key);
        const onDisk = reusable && !cached && memberId != null ? await readChatAttachmentOnDisk(memberId, url) : undefined;
        if (!isCurrent()) throw aborted();
        if (reusable && (cached || onDisk)) {
            const access = await assertChatAttachmentAccess(url, signal).then(cacheKey => ({ cacheKey }), error => {
                const status = responseStatus(error);
                if (status === 404 && isCurrent()) invalidateChatImages([scope.messageId]);
                // 이전 서버가 HEAD를 지원하지 않으면 같은 참가자 GET으로 다시 확인한다.
                if (status !== 405 && status !== 501) throw error;
                return null;
            });
            if (!isCurrent()) throw aborted();
            if (access) {
                if (cached) return cached;
                const restored = await decryptChatAttachment(onDisk, access.cacheKey);
                if (!isCurrent()) throw aborted();
                if (restored) {
                    rememberChatImage(key, restored, scope);
                    if (onDisk && chatParticipantImageId(url)) void refreshVerifiedChatPhotoOnDisk(onDisk, () => isChatImageScopeCurrent(scope));
                    return restored;
                }
            }
        }
        const { blob, cacheKey } = await getAttachment(url, signal);
        if (!isCurrent()) throw aborted();
        if (reusable) {
            rememberChatImage(key, blob, scope);
            const savedOnDisk = rememberChatAttachmentOnDisk({ memberId, messageId: scope.messageId, url, blob, cacheKey,
                isCurrent: () => isChatImageScopeCurrent(scope) });
            // 원본을 처음 열 때는 저장을 시도한 뒤 표시해 탭을 닫아도 다시 사용할 수 있게 한다.
            if (chatParticipantImageId(url) && !url.endsWith('/thumbnail')) {
                await savedOnDisk;
                if (!isCurrent()) throw aborted();
            }
        }
        return blob;
    } catch (error) {
        const status = responseStatus(error);
        if (reusable && isCurrent()) {
            if (status === 401 || status === 403 || status === 410) invalidateChatImages([scope.messageId]);
            else if (status === 404) forgetCachedChatImage(key);
        }
        throw error;
    }
}

function start(job: Flight) {
    if (!current(job)) { finish(job, { error: aborted() }); return; }
    active += 1;
    Promise.resolve().then(() => readVerifiedAttachment(job, () => current(job), getChatImageAttachment))
        .then(blob => finish(job, { blob }), error => finish(job, { error }))
        .finally(() => { active -= 1; drain(); });
}

/** 현재 대화 조회에서 확인된 축소본에만 짧게 권한 확인을 공유한다. */
export function readFreshThreadThumbnail(url: string, roomScope: string, readStartedAt?: number) {
    if (readStartedAt === undefined || !Number.isFinite(readStartedAt) || !chatParticipantImageId(url) || !url.endsWith('/thumbnail')) return undefined;
    const age = Date.now() - readStartedAt;
    if (age < 0 || age >= THREAD_THUMBNAIL_ACCESS_MS) return undefined;
    const scope = chatImageCacheScope(url);
    return isChatImageScopeCurrent(scope) ? cachedChatImage(chatAttachmentCacheKey(url, roomScope, scope)) : undefined;
}

export function requestChatDocumentBlob(url: string, signal: AbortSignal, isCurrent: () => boolean, roomScope: string) {
    const scope = chatImageCacheScope(url);
    const identity = attachmentIdentity(url, roomScope, scope, Boolean(chatParticipantDocumentId(url)));
    const memberId = useAuthStore.getState().user?.id;
    const requestSignal = AbortSignal.any([signal, scope.signal]);
    const valid = () => !requestSignal.aborted && isCurrent() && (!identity.reusable || isChatImageScopeCurrent(scope));
    return readVerifiedAttachment({ url, ...identity, scope, signal: requestSignal, memberId }, valid, getChatDocumentAttachment);
}

function attachmentIdentity(url: string, roomScope: string, scope: AttachmentRequest['scope'], reusable: boolean) {
    return reusable
        ? { reusable: true, key: chatAttachmentCacheKey(url, roomScope, scope) } as const
        : { reusable: false, key: Symbol() } as const;
}

/** 동시 읽기는 두 개로 제한하고 참가자 사진만 같은 세션·방 안에서 합친다. */
export function requestChatImageBlob(url: string, signal: AbortSignal, isCurrent: () => boolean, roomScope = '') {
    if (signal.aborted || !isCurrent()) return Promise.reject(aborted());
    const scope = chatImageCacheScope(url);
    const identity = attachmentIdentity(url, roomScope, scope, Boolean(chatParticipantImageId(url)));
    let job = flights.get(identity.key);
    if (!job) {
        if (active >= MAX_ACTIVE && queue.length >= MAX_QUEUED) {
            return Promise.reject(Object.assign(new Error('사진 요청이 많아요. 잠시 후 다시 시도해주세요.'), { status: 429 }));
        }
        const controller = new AbortController();
        job = { ...identity, url, scope, controller,
            memberId: useAuthStore.getState().user?.id,
            signal: AbortSignal.any([controller.signal, scope.signal]), readers: new Set() };
        flights.set(job.key, job);
    }
    const shared = job.readers.size > 0;
    const promise = new Promise<Blob>((resolve, reject) => {
        const reader: Reader = {
            signal, isCurrent, resolve, reject,
            cancel() {
                signal.removeEventListener('abort', reader.cancel);
                job.readers.delete(reader);
                reject(aborted());
                abandon(job);
            },
        };
        job.readers.add(reader);
        signal.addEventListener('abort', reader.cancel, { once: true });
    });
    if (!shared) {
        if (active < MAX_ACTIVE) start(job);
        else queue.push(job);
    }
    return promise;
}
