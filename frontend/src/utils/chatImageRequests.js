import { assertChatAttachmentAccess, getChatDocumentAttachment, getChatImageAttachment } from './chatImageTransfer';
import { decryptChatAttachment, readChatAttachmentOnDisk, refreshVerifiedChatPhotoOnDisk,
    rememberChatAttachmentOnDisk } from './chatAttachmentDiskCache';
import { cachedChatImage, chatAttachmentCacheKey, chatImageCacheScope, chatParticipantDocumentId, chatParticipantImageId,
    forgetCachedChatImage, invalidateChatImages, isChatImageScopeCurrent, rememberChatImage } from './chatImageCache';
import useAuthStore from '../store/useAuthStore';

const MAX_ACTIVE = 2;
const MAX_QUEUED = 32;
const THREAD_THUMBNAIL_ACCESS_MS = 5_000;
const queue = [];
const flights = new Map();
let active = 0;
const aborted = () => new DOMException('첨부 파일 요청을 중단했어요.', 'AbortError');
const current = job => !job.signal.aborted && (!job.reusable || isChatImageScopeCurrent(job.scope))
    && [...job.readers].some(reader => !reader.signal.aborted && reader.isCurrent());

function drain() {
    while (active < MAX_ACTIVE && queue.length) start(queue.shift());
}
function remove(job) { if (flights.get(job.key) === job) flights.delete(job.key); }
function finish(job, blob, error) {
    remove(job);
    for (const reader of job.readers) {
        reader.signal.removeEventListener('abort', reader.cancel);
        if (reader.signal.aborted || !reader.isCurrent() || job.scope.signal.aborted) reader.reject(aborted());
        else if (error) reader.reject(error);
        else if (job.reusable && !isChatImageScopeCurrent(job.scope)) reader.reject(aborted());
        else reader.resolve(blob);
    }
    job.readers.clear();
}
function abandon(job) {
    if (job.readers.size) return;
    job.controller.abort();
    remove(job);
    const index = queue.indexOf(job);
    if (index !== -1) queue.splice(index, 1);
}
async function readVerifiedAttachment({ url, key, scope, signal, reusable, memberId }, isCurrent, getAttachment) {
    try {
        if (!isCurrent()) throw aborted();
        const cached = reusable && cachedChatImage(key);
        const onDisk = reusable && !cached && memberId != null ? await readChatAttachmentOnDisk(memberId, url) : undefined;
        if (!isCurrent()) throw aborted();
        if (cached || onDisk) {
            const access = await assertChatAttachmentAccess(url, signal).then(cacheKey => ({ cacheKey }), error => {
                const status = error?.status ?? error?.response?.status;
                if (status === 404 && isCurrent()) invalidateChatImages([scope.messageId]);
                // 이전 서버가 HEAD를 지원하지 않으면 같은 참가자 GET으로 다시 확인한다.
                if (![405, 501].includes(status)) throw error;
                return null;
            });
            if (!isCurrent()) throw aborted();
            if (access) {
                if (cached) return cached;
                const restored = await decryptChatAttachment(onDisk, access.cacheKey);
                if (!isCurrent()) throw aborted();
                if (restored) {
                    rememberChatImage(key, restored, scope);
                    if (chatParticipantImageId(url)) void refreshVerifiedChatPhotoOnDisk(onDisk, () => isChatImageScopeCurrent(scope));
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
        const status = error?.status ?? error?.response?.status;
        if (reusable && isCurrent()) {
            if ([401, 403, 410].includes(status)) invalidateChatImages([scope.messageId]);
            else if (status === 404) forgetCachedChatImage(key);
        }
        throw error;
    }
}

function start(job) {
    if (!current(job)) { finish(job, null, aborted()); return; }
    active += 1;
    Promise.resolve().then(() => readVerifiedAttachment(job, () => current(job), getChatImageAttachment))
        .then(blob => finish(job, blob), error => finish(job, null, error))
        .finally(() => { active -= 1; drain(); });
}

/** 현재 대화 조회에서 확인된 축소본에만 짧게 권한 확인을 공유한다. */
export function readFreshThreadThumbnail(url, roomScope, readStartedAt) {
    if (!Number.isFinite(readStartedAt) || !chatParticipantImageId(url) || !url.endsWith('/thumbnail')) return undefined;
    const age = Date.now() - readStartedAt;
    if (age < 0 || age >= THREAD_THUMBNAIL_ACCESS_MS) return undefined;
    const scope = chatImageCacheScope(url);
    return isChatImageScopeCurrent(scope) ? cachedChatImage(chatAttachmentCacheKey(url, roomScope, scope)) : undefined;
}

export function requestChatDocumentBlob(url, signal, isCurrent, roomScope) {
    const scope = chatImageCacheScope(url);
    const reusable = Boolean(chatParticipantDocumentId(url));
    const key = reusable ? chatAttachmentCacheKey(url, roomScope, scope) : undefined;
    const memberId = useAuthStore.getState().user?.id;
    const requestSignal = AbortSignal.any([signal, scope.signal]);
    const valid = () => !requestSignal.aborted && isCurrent() && (!reusable || isChatImageScopeCurrent(scope));
    return readVerifiedAttachment({ url, key, scope, signal: requestSignal, reusable, memberId }, valid, getChatDocumentAttachment);
}

/** 동시 읽기는 두 개로 제한하고 참가자 사진만 같은 세션·방 안에서 합친다. */
export function requestChatImageBlob(url, signal, isCurrent, roomScope = '') {
    if (signal.aborted || !isCurrent()) return Promise.reject(aborted());
    const scope = chatImageCacheScope(url);
    const reusable = Boolean(chatParticipantImageId(url));
    const key = reusable ? chatAttachmentCacheKey(url, roomScope, scope) : Symbol();
    let job = flights.get(key);
    if (!job) {
        if (active >= MAX_ACTIVE && queue.length >= MAX_QUEUED) {
            const error = new Error('사진 요청이 많아요. 잠시 후 다시 시도해주세요.');
            error.status = 429;
            return Promise.reject(error);
        }
        const controller = new AbortController();
        job = { key, url, scope, reusable, controller,
            memberId: useAuthStore.getState().user?.id,
            signal: AbortSignal.any([controller.signal, scope.signal]), readers: new Set() };
        flights.set(key, job);
    }
    const shared = job.readers.size > 0;
    const promise = new Promise((resolve, reject) => {
        const reader = { signal, isCurrent, resolve, reject };
        reader.cancel = () => {
            signal.removeEventListener('abort', reader.cancel);
            job.readers.delete(reader);
            reject(aborted());
            abandon(job);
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
