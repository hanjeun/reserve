import { Blob as NativeBlob, Buffer } from 'node:buffer';
import { webcrypto } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const entries = vi.hoisted(() => new Map());
const beforeTransaction = vi.hoisted(() => vi.fn());
vi.mock('./localDraftDatabase', () => ({
    createTransactions: () => async (_, __, operation) => {
        await beforeTransaction();
        const requests = [];
        const request = result => { const read = { result }; requests.push(read); return read; };
        const result = operation({
            get: key => request(entries.get(key)),
            getAll: () => request([...entries.values()]),
            put: entry => entries.set(entry.key, entry),
            delete: key => entries.delete(key),
            index: name => ({
                getAll: value => request([...entries.values()].filter(entry => entry[name] === value)),
                getAllKeys: value => request([...entries.values()].filter(entry => entry[name] === value).map(entry => entry.key)),
            }),
        });
        for (const read of requests) read.onsuccess?.();
        return result;
    },
}));

const ttl = 7 * 24 * 60 * 60 * 1000;
const fixture = {
    memberId: 7, messageId: '33', url: '/api/v1/chat/files/33',
    blob: new NativeBlob(['%PDF synthetic attachment'], { type: 'application/octet-stream' }),
    cacheKey: Buffer.alloc(32, 4).toString('base64'), isCurrent: () => true,
};

beforeEach(() => {
    entries.clear();
    sessionStorage.clear();
    beforeTransaction.mockReset();
    vi.stubGlobal('indexedDB', {});
    vi.stubGlobal('crypto', webcrypto);
    vi.stubGlobal('Blob', NativeBlob);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it('keeps only ciphertext across reload, scoped to the same account and authorized key', async () => {
    const disk = await import('./chatAttachmentDiskCache');
    await disk.rememberChatAttachmentOnDisk(fixture);
    const stored = [...entries.values()][0];
    expect(stored).not.toHaveProperty('cacheKey');
    expect(stored).not.toHaveProperty('blob');
    expect(await stored.encrypted.text()).not.toContain('synthetic attachment');

    vi.resetModules();
    const reopened = await import('./chatAttachmentDiskCache');
    expect(await reopened.readChatAttachmentOnDisk(8, fixture.url)).toBeUndefined();
    const entry = await reopened.readChatAttachmentOnDisk(7, '/api/chat/files/33');
    expect(await reopened.decryptChatAttachment(entry, undefined)).toBeUndefined();
    const pdf = await reopened.decryptChatAttachment(entry, fixture.cacheKey);
    expect(pdf.type).toBe(fixture.blob.type);
    expect(await pdf.text()).toBe(await fixture.blob.text());
    expect(await reopened.decryptChatAttachment(entry, Buffer.alloc(32, 3).toString('base64'))).toBeUndefined();
    expect(await reopened.readChatAttachmentOnDisk(7, fixture.url)).toBeUndefined();
});

it('counts encrypted bytes and clears only the selected member without exposing file data', async () => {
    const disk = await import('./chatAttachmentDiskCache');
    await disk.rememberChatAttachmentOnDisk(fixture);
    await disk.rememberChatAttachmentOnDisk({ ...fixture, memberId: 8 });
    const usage = { count: 1, bytes: fixture.blob.size + 16 };
    expect(await disk.readChatAttachmentUsage(7)).toEqual(usage);
    await disk.clearMemberChatAttachments(7);
    expect(await disk.readChatAttachmentUsage(7)).toEqual({ count: 0, bytes: 0 });
    expect(await disk.readChatAttachmentUsage(8)).toEqual(usage);
    expect(await disk.readChatAttachmentUsage(null)).toBeNull();
    beforeTransaction.mockRejectedValueOnce(new Error('blocked'));
    expect(await disk.readChatAttachmentUsage(8)).toBeNull();
});

it('drops expired, removed and signed-out entries and skips stale writes', async () => {
    const disk = await import('./chatAttachmentDiskCache');
    const now = Date.now();
    const time = vi.spyOn(Date, 'now').mockReturnValue(now);
    await disk.rememberChatAttachmentOnDisk(fixture);
    time.mockReturnValue(now + ttl);
    expect(await disk.readChatAttachmentOnDisk(7, fixture.url)).toBeUndefined();
    await disk.rememberChatAttachmentOnDisk(fixture);
    await disk.removeChatAttachmentsOnDisk(['33']);
    expect(await disk.readChatAttachmentOnDisk(7, fixture.url)).toBeUndefined();

    await disk.rememberChatAttachmentOnDisk(fixture);
    await disk.rememberChatAttachmentOnDisk({ ...fixture, memberId: 8 });
    await disk.clearMemberChatAttachments(7);
    await disk.rememberChatAttachmentOnDisk({ ...fixture, isCurrent: () => false });
    expect(await disk.readChatAttachmentOnDisk(7, fixture.url)).toBeUndefined();
    expect(await disk.readChatAttachmentOnDisk(8, fixture.url)).toBeDefined();
});

it('keeps verified photos across reload for up to 90 days and renews a still-valid legacy photo', async () => {
    const disk = await import('./chatAttachmentDiskCache');
    const day = 24 * 60 * 60 * 1000;
    const now = Date.now();
    const time = vi.spyOn(Date, 'now').mockReturnValue(now);
    const photo = { ...fixture, url: '/api/chat/images/33', blob: new NativeBlob(['synthetic photo'], { type: 'image/png' }) };
    await disk.rememberChatAttachmentOnDisk(photo);
    const stored = await disk.readChatAttachmentOnDisk(7, photo.url);
    expect(stored.expiresAt).toBe(now + 90 * day);
    entries.set(stored.key, { ...stored, expiresAt: now + 7 * day });

    time.mockReturnValue(now + 5 * day);
    vi.resetModules();
    const reopened = await import('./chatAttachmentDiskCache');
    const previous = await reopened.readChatAttachmentOnDisk(7, photo.url);
    const restored = await reopened.decryptChatAttachment(previous, photo.cacheKey);
    expect(await restored.text()).toBe('synthetic photo');
    await reopened.refreshVerifiedChatPhotoOnDisk(previous, () => true);
    const renewed = await reopened.readChatAttachmentOnDisk(7, photo.url);
    expect(renewed.expiresAt).toBe(now + 95 * day);
    expect(renewed.encrypted).toBe(stored.encrypted);
    time.mockReturnValue(now + 95 * day);
    expect(await reopened.readChatAttachmentOnDisk(7, photo.url)).toBeUndefined();
});

it('does not renew a photo removed or replaced while it was being read', async () => {
    const disk = await import('./chatAttachmentDiskCache');
    const now = Date.now();
    const time = vi.spyOn(Date, 'now').mockReturnValue(now);
    const photo = { ...fixture, url: '/api/chat/images/33', blob: new NativeBlob(['synthetic photo'], { type: 'image/png' }) };
    await disk.rememberChatAttachmentOnDisk(photo);
    const read = await disk.readChatAttachmentOnDisk(7, photo.url);
    await disk.removeChatAttachmentsOnDisk(['33']);
    time.mockReturnValue(now + 2 * 24 * 60 * 60 * 1000);
    await disk.refreshVerifiedChatPhotoOnDisk(read, () => true);
    expect(entries.size).toBe(0);

    const replacement = { ...read, iv: new Uint8Array(12) };
    entries.set(read.key, replacement);
    await disk.refreshVerifiedChatPhotoOnDisk(read, () => true);
    expect(entries.get(read.key)).toBe(replacement);
});

it('waits for the account deletion to commit, coalesces duplicate cleanup and releases the timer', async () => {
    const disk = await import('./chatAttachmentDiskCache');
    await disk.rememberChatAttachmentOnDisk(fixture);
    vi.useFakeTimers();
    let commit;
    beforeTransaction.mockClear().mockImplementationOnce(() => new Promise(resolve => { commit = resolve; }));
    const resumed = vi.fn();
    const wait = disk.waitForChatAttachmentCleanup(7).then(resumed);
    const duplicate = disk.clearMemberChatAttachments(7);
    expect(beforeTransaction).toHaveBeenCalledTimes(1);
    expect(await disk.readChatAttachmentOnDisk(7, fixture.url)).toBeUndefined();
    await vi.advanceTimersByTimeAsync(499);
    expect(resumed).not.toHaveBeenCalled();
    commit();
    await Promise.all([wait, duplicate]);
    expect(resumed).toHaveBeenCalledOnce();
    expect(entries.size).toBe(0);
    expect(sessionStorage.length).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
});

it('bounds a stalled logout and retries a failed cleanup on restart without reading other accounts', async () => {
    const disk = await import('./chatAttachmentDiskCache');
    await disk.rememberChatAttachmentOnDisk(fixture);
    await disk.rememberChatAttachmentOnDisk({ ...fixture, memberId: 8 });
    vi.useFakeTimers();
    let fail;
    beforeTransaction.mockImplementationOnce(() => new Promise((_, reject) => { fail = reject; }));
    const elapsed = vi.fn();
    const waiting = disk.waitForChatAttachmentCleanup(7).then(elapsed);
    await vi.advanceTimersByTimeAsync(500);
    await waiting;
    expect(elapsed).toHaveBeenCalledOnce();
    expect(JSON.parse(sessionStorage.getItem('reserve:chat:pending-attachment-removals'))).toEqual(['7']);
    fail(new Error('closed before commit'));
    await disk.clearMemberChatAttachments(7);
    vi.resetModules();
    const reopened = await import('./chatAttachmentDiskCache');
    beforeTransaction.mockRejectedValueOnce(new Error('blocked'));
    await reopened.resumeChatAttachmentCleanup();
    expect(await reopened.readChatAttachmentOnDisk(7, fixture.url)).toBeUndefined();
    expect(sessionStorage.length).toBe(1);
    await reopened.resumeChatAttachmentCleanup();
    expect(await reopened.readChatAttachmentOnDisk(7, fixture.url)).toBeUndefined();
    expect(await reopened.readChatAttachmentOnDisk(8, fixture.url)).toBeDefined();
    expect(sessionStorage.length).toBe(0);
    beforeTransaction.mockClear();
    await reopened.resumeChatAttachmentCleanup();
    expect(beforeTransaction).not.toHaveBeenCalled();
});
