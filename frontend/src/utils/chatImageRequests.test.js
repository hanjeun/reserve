import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { readFreshThreadThumbnail, requestChatDocumentBlob, requestChatImageBlob } from './chatImageRequests';
import { clearChatImageCache, invalidateChatImages } from './chatImageCache';
import { advanceSession } from '../api/sessionScope';
import { assertChatAttachmentAccess, getChatDocumentAttachment, getChatImageAttachment } from './chatImageTransfer';
import { decryptChatAttachment, readChatAttachmentOnDisk, refreshVerifiedChatPhotoOnDisk,
    rememberChatAttachmentOnDisk } from './chatAttachmentDiskCache';

vi.mock('./chatImageTransfer', () => ({ getChatImageAttachment: vi.fn(), getChatDocumentAttachment: vi.fn(), assertChatAttachmentAccess: vi.fn() }));
const auth = vi.hoisted(() => ({ user: null }));
vi.mock('../store/useAuthStore', () => ({ default: { getState: () => auth } }));
vi.mock('./chatAttachmentDiskCache', () => ({
    readChatAttachmentOnDisk: vi.fn(), decryptChatAttachment: vi.fn(), rememberChatAttachmentOnDisk: vi.fn(),
    refreshVerifiedChatPhotoOnDisk: vi.fn(), removeChatAttachmentsOnDisk: vi.fn(),
}));

let controllers;
let requests;
let finishes;
const flush = async () => { for (let i = 0; i < 8; i += 1) await Promise.resolve(); };
const request = (id, current = () => true) => {
    const controller = new AbortController();
    controllers.push(controller);
    const pending = requestChatImageBlob(`/api/chat/images/${id}`, controller.signal, current);
    pending.catch(() => {});
    requests.push(pending);
    return pending;
};
beforeEach(() => {
    clearChatImageCache();
    auth.user = null;
    assertChatAttachmentAccess.mockReset().mockResolvedValue(undefined);
    getChatDocumentAttachment.mockReset();
    readChatAttachmentOnDisk.mockReset();
    decryptChatAttachment.mockReset();
    rememberChatAttachmentOnDisk.mockReset();
    refreshVerifiedChatPhotoOnDisk.mockClear();
    controllers = []; requests = []; finishes = [];
    getChatImageAttachment.mockReset().mockImplementation((url, signal) => new Promise((resolve, reject) => {
        finishes.push(blob => resolve({ blob }));
        signal.addEventListener('abort', () => reject(new DOMException('cancelled', 'AbortError')), { once: true });
    }));
});
afterEach(async () => {
    controllers.forEach(controller => controller.abort());
    await Promise.allSettled(requests);
    await flush();
    clearChatImageCache();
});

it('bounds reads at two and pending work at 32, removing aborted queued work immediately', async () => {
    for (let id = 1; id <= 34; id += 1) request(id);
    await flush();
    expect(getChatImageAttachment).toHaveBeenCalledTimes(2);
    await expect(request(35)).rejects.toMatchObject({ status: 429 });
    controllers[2].abort();
    await expect(requests[2]).rejects.toMatchObject({ name: 'AbortError' });
    request(36); // 취소된 대기 항목은 이미 동시 처리 자리를 반환했다.
    finishes[0](new Blob(['png'], { type: 'image/png' }));
    await flush();
    expect(getChatImageAttachment).toHaveBeenCalledTimes(3);
    expect(getChatImageAttachment.mock.calls[2][0]).toBe('/api/chat/images/4');
});

it('drops stale queued work before reading and rejects late active success after its account changes', async () => {
    let current = true;
    request(1, () => current);
    request(2, () => current);
    request(3, () => current);
    await flush();
    current = false;
    finishes.forEach(finish => finish(new Blob(['png'], { type: 'image/png' })));
    await expect(Promise.all(requests)).rejects.toMatchObject({ name: 'AbortError' });
    await flush();
    expect(getChatImageAttachment).toHaveBeenCalledTimes(2);
    expect((await Promise.allSettled(requests)).every(result => result.status === 'rejected')).toBe(true);
});

it('shares a participant read until its last reader leaves', async () => {
    const first = request(91); const second = request(91);
    await flush();
    expect(getChatImageAttachment).toHaveBeenCalledTimes(1);
    const signal = getChatImageAttachment.mock.calls[0][1];
    controllers[0].abort();
    await expect(first).rejects.toMatchObject({ name: 'AbortError' });
    expect(signal.aborted).toBe(false);
    finishes[0](new Blob(['shared'], { type: 'image/png' }));
    expect(await second).toBeInstanceOf(Blob);
});

it('revalidates a cached image without downloading it and rejects revoked access', async () => {
    const first = request(92); await flush();
    const blob = new Blob(['private'], { type: 'image/png' });
    finishes[0](blob); expect(await first).toBe(blob); await flush();
    expect(await request(92)).toBe(blob);
    expect(assertChatAttachmentAccess).toHaveBeenCalledTimes(1);
    expect(getChatImageAttachment).toHaveBeenCalledTimes(1);
    await flush();
    invalidateChatImages([777]);
    expect(await request(92)).toBe(blob);
    expect(getChatImageAttachment).toHaveBeenCalledTimes(1);
    await flush();
    assertChatAttachmentAccess.mockRejectedValueOnce(Object.assign(new Error('hidden'), { status: 404 }));
    await expect(request(92)).rejects.toMatchObject({ status: 404 });
    expect(getChatImageAttachment).toHaveBeenCalledTimes(1);
});

it('finishes the first original photo save before handing it to the preview', async () => {
    auth.user = { id: 7 };
    let save;
    rememberChatAttachmentOnDisk.mockImplementationOnce(() => new Promise(resolve => { save = resolve; }));
    const original = request(102);
    const shown = vi.fn();
    void original.then(shown);
    await flush();
    const photo = new Blob(['original'], { type: 'image/png' });
    finishes[0](photo);
    await flush();
    expect(shown).not.toHaveBeenCalled();
    save();
    expect(await original).toBe(photo);
});

it('never shares or browser-caches report evidence reads', async () => {
    const evidence = () => {
        const controller = new AbortController(); controllers.push(controller);
        const pending = requestChatImageBlob('/api/admin/chat/reports/1/images/93', controller.signal, () => true);
        pending.catch(() => {}); requests.push(pending); return pending;
    };
    const first = evidence(), second = evidence(); await flush();
    expect(getChatImageAttachment).toHaveBeenCalledTimes(2);
    finishes.forEach(finish => finish(new Blob(['evidence'], { type: 'image/png' })));
    await Promise.all([first, second]); await flush();
    const third = evidence(); await flush();
    expect(getChatImageAttachment).toHaveBeenCalledTimes(3);
    expect(assertChatAttachmentAccess).not.toHaveBeenCalled();
    finishes[2](new Blob(['evidence'], { type: 'image/png' })); await third;
});

it('aborts active and queued reads on account change and discards the previous cache', async () => {
    const cached = request(94); await flush();
    finishes[0](new Blob(['old account'], { type: 'image/png' })); await cached; await flush();
    const first = request(95), second = request(96), queued = request(97); await flush();
    advanceSession();
    const settled = await Promise.allSettled([first, second, queued]);
    expect(settled.every(result => result.status === 'rejected')).toBe(true);
    await flush();
    const fresh = request(94); await flush();
    expect(assertChatAttachmentAccess).not.toHaveBeenCalled();
    expect(getChatImageAttachment.mock.calls.at(-1)[0]).toBe('/api/chat/images/94');
    finishes.at(-1)(new Blob(['new account'], { type: 'image/png' })); await fresh;
});

it('rejects a photo response that arrives after its deletion is known', async () => {
    const first = request(98); await flush();
    invalidateChatImages([98]);
    finishes[0](new Blob(['withdrawn'], { type: 'image/png' }));
    await expect(first).rejects.toMatchObject({ name: 'AbortError' });
    await flush();
    const retry = request(98); await flush();
    expect(getChatImageAttachment).toHaveBeenCalledTimes(2);
    expect(assertChatAttachmentAccess).not.toHaveBeenCalled();
    finishes[1](new Blob(['authorized response'], { type: 'image/png' })); await retry;
});

it('uses the latest room permission only for its own cached thumbnail and drops it when hidden', async () => {
    const path = '/api/chat/images/99/thumbnail';
    const signal = new AbortController().signal;
    const room = 'room-1';
    const loading = requestChatImageBlob(path, signal, () => true, room);
    await flush();
    const photo = new Blob(['thumbnail'], { type: 'image/png' });
    finishes[0](photo);
    expect(await loading).toBe(photo);

    const readStartedAt = Date.now();
    expect(readFreshThreadThumbnail(path, room, readStartedAt)).toBe(photo);
    expect(readFreshThreadThumbnail(path, 'room-2', readStartedAt)).toBeUndefined();
    expect(readFreshThreadThumbnail(path, room, readStartedAt - 5_000)).toBeUndefined();
    invalidateChatImages([99]);
    expect(readFreshThreadThumbnail(path, room, readStartedAt)).toBeUndefined();
    expect(assertChatAttachmentAccess).not.toHaveBeenCalled();
});

it('never reuses a cached document after its access is revoked', async () => {
    const path = '/api/chat/files/103';
    const signal = new AbortController().signal;
    const document = new Blob(['%PDF-1.7'], { type: 'application/octet-stream' });
    const download = () => requestChatDocumentBlob(path, signal, () => true, 'room-1');
    getChatDocumentAttachment.mockResolvedValueOnce({ blob: document });
    expect(await download()).toBe(document);
    assertChatAttachmentAccess.mockRejectedValueOnce(Object.assign(new Error('hidden'), { status: 404 }));
    await expect(download()).rejects.toMatchObject({ status: 404 });
    expect(assertChatAttachmentAccess).toHaveBeenCalledOnce();
    expect(getChatDocumentAttachment).toHaveBeenCalledOnce();
    getChatDocumentAttachment.mockRejectedValueOnce(Object.assign(new Error('gone'), { status: 404 }));
    await expect(download()).rejects.toMatchObject({ status: 404 });
    expect(getChatDocumentAttachment).toHaveBeenCalledTimes(2);
});

it.each(['photo', 'document'])('reuses encrypted %s bytes after a reload only after a new permission check', async kind => {
    auth.user = { id: 7 };
    const signal = new AbortController().signal;
    const image = kind === 'photo';
    const path = image ? '/api/chat/images/210/thumbnail' : '/api/chat/files/211';
    const send = () => (image ? requestChatImageBlob : requestChatDocumentBlob)(path, signal, () => true, 'fixture-room');
    const blob = new Blob(['attachment']);
    const fetchAttachment = image ? getChatImageAttachment : getChatDocumentAttachment;
    fetchAttachment.mockResolvedValueOnce({ blob, cacheKey: 'fixture-key' });
    expect(await send()).toBe(blob);
    expect(rememberChatAttachmentOnDisk).toHaveBeenCalledWith(expect.objectContaining({ memberId: 7, url: path, blob }));

    clearChatImageCache();
    const encrypted = { key: 'fixture-entry' };
    readChatAttachmentOnDisk.mockResolvedValue(encrypted);
    assertChatAttachmentAccess.mockResolvedValueOnce('fixture-key');
    decryptChatAttachment.mockResolvedValueOnce(blob);
    expect(await send()).toBe(blob);
    expect(assertChatAttachmentAccess).toHaveBeenCalledWith(path, expect.any(AbortSignal));
    expect(decryptChatAttachment).toHaveBeenCalledWith(encrypted, 'fixture-key');
    expect(refreshVerifiedChatPhotoOnDisk).toHaveBeenCalledTimes(image ? 1 : 0);
    expect(fetchAttachment).toHaveBeenCalledOnce();

    clearChatImageCache();
    assertChatAttachmentAccess.mockRejectedValueOnce(Object.assign(new Error('hidden'), { status: 404 }));
    await expect(send()).rejects.toMatchObject({ status: 404 });
    expect(decryptChatAttachment).toHaveBeenCalledOnce();
    expect(refreshVerifiedChatPhotoOnDisk).toHaveBeenCalledTimes(image ? 1 : 0);
    expect(fetchAttachment).toHaveBeenCalledOnce();
});
