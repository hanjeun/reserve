import { describe, expect, it, vi } from 'vitest';
import chatService from './chatService';
import api from '../api/axios';
import { cachedChatImage, chatImageCacheScope, clearChatImageCache, rememberChatImage } from '../utils/chatImageCache';

vi.mock('../api/axios', () => ({ default: { get: vi.fn(), post: vi.fn(), head: vi.fn(), put: vi.fn(), delete: vi.fn() } }));
describe('chat transport contracts', () => {
    it('distinguishes personal history clearing from leaving a room', () => {
        chatService.clearMessages(42, 'OWNER');
        chatService.leave(42, 'MEMBER');
        expect(api.delete).toHaveBeenCalledWith('/api/chat/rooms/42/messages', { params: { viewerRole: 'OWNER' } });
        expect(api.put).toHaveBeenCalledWith('/api/chat/rooms/42/leave', undefined, { params: { viewerRole: 'MEMBER' } });
    });
    it('opens the public target and reuses the room with a stable client message ID', () => {
        api.post.mockClear();
        const signal = new AbortController().signal;
        const id = '00000000-0000-4000-8000-000000000009';
        chatService.openDirectProfile(id, signal);
        chatService.openDirectRoom(55);
        chatService.sendDirect(55, '안녕하세요', 'client-55', { signal });
        expect(api.post.mock.calls).toEqual([
            ['/api/chat/direct/profiles/' + id + '/open', undefined, { signal }],
            ['/api/chat/direct/rooms/55/open'],
            ['/api/chat/direct/rooms/55/messages', { content: '안녕하세요', clientMessageId: 'client-55' }, { signal }],
        ]);
        api.post.mockClear();
    });
    it('sends the received cursor for each reader while preserving legacy read calls', () => {
        api.post.mockClear();
        chatService.markRead(10, 'MEMBER', 51);
        chatService.markRead(10, 'OWNER', 0);
        chatService.markAdminSupportRead(11, 72);
        chatService.markRead(10, 'MEMBER');
        chatService.markAdminSupportRead(11);
        expect(api.post.mock.calls).toEqual([
            ['/api/chat/rooms/10/read', undefined, { params: { viewerRole: 'MEMBER', readThroughId: 51 } }],
            ['/api/chat/rooms/10/read', undefined, { params: { viewerRole: 'OWNER', readThroughId: 0 } }],
            ['/api/admin/chat/rooms/11/read', undefined, { params: { readThroughId: 72 } }],
            ['/api/chat/rooms/10/read', undefined, { params: { viewerRole: 'MEMBER' } }],
            ['/api/admin/chat/rooms/11/read'],
        ]);
        api.post.mockClear();
    });

    it('opens rooms with explicit POST writes, not GET reads', () => {
        chatService.getSupport(); chatService.getStore(5); chatService.getStoreInboxRoom(6); chatService.getAdminSupportRoom(7);
        expect(api.post.mock.calls.map(([path]) => path)).toEqual([
            '/api/chat/support/open', '/api/chat/stores/5/open', '/api/chat/store-inbox/6/open', '/api/admin/chat/rooms/7/open',
        ]);
        expect(api.get).not.toHaveBeenCalled();
    });
    it('sends multipart photos without overriding the boundary and reads authenticated blobs', () => {
        api.post.mockClear();
        const photo = new File(['image'], 'photo.png', { type: 'image/png' });
        chatService.sendImage(10, photo, '', 'attempt');
        const [path, form, options] = api.post.mock.calls[0];
        expect(path).toBe('/api/chat/rooms/10/images');
        expect(form.get('image')).toBe(photo);
        expect(form.get('clientMessageId')).toBe('attempt');
        expect(options).toBeUndefined();
        chatService.getImage('/api/chat/images/33');
        expect(api.get).toHaveBeenCalledWith('/api/chat/images/33', { responseType: 'blob', chatAttachmentCache: true, signal: undefined });
    });
});

it.each(['/api/chat/images/33', '/api/chat/files/35'])('revalidates %s with a body-free authenticated HEAD', async path => {
    const signal = new AbortController().signal;
    api.head.mockResolvedValueOnce(null);
    expect(await chatService.checkAttachmentAccess(path, signal)).toBeNull();
    expect(api.head).toHaveBeenCalledWith(path, { chatAttachmentCache: true, signal });
});

it('keeps unrelated cached photos when a retraction poll returns historical deletions', async () => {
    const first = chatImageCacheScope('/api/chat/images/11');
    const second = chatImageCacheScope('/api/chat/images/12');
    const blob = new Blob(['private']);
    rememberChatImage('first', blob, first); rememberChatImage('second', blob, second);
    api.get.mockResolvedValueOnce({ messages: [{ id: 11 }], hiddenMessageIds: [500] });
    await chatService.pollRetractions(10);
    expect(cachedChatImage('first')).toBeUndefined();
    expect(cachedChatImage('second')).toBe(blob);
    clearChatImageCache();
});
