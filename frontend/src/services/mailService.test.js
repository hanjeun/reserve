import { webcrypto } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import api from '../api/axios';
import { isCurrentSession } from '../api/sessionScope';

vi.mock('../api/axios', () => ({ default: { post: vi.fn() } }));
vi.mock('../api/sessionScope', () => ({ isCurrentSession: vi.fn() }));

const endpoint = '/api/admin/mail/compose';
const form = { toEmail: 'sample@example.test', subject: '메일', body: '내용', marketing: false };
const sentKey = index => api.post.mock.calls[index][2].headers['Idempotency-Key'];

describe('관리자 메일 재시도', () => {
    beforeEach(() => {
        api.post.mockReset();
        isCurrentSession.mockReturnValue(true);
        vi.stubGlobal('crypto', webcrypto);
        const storage = new Map();
        vi.stubGlobal('sessionStorage', {
            getItem: key => storage.get(key) ?? null,
            setItem: (key, value) => storage.set(key, value),
            removeItem: key => storage.delete(key),
        });
    });
    afterEach(() => vi.unstubAllGlobals());

    it('응답이 끊겨 새로고침해도 요청 번호를 유지하고 성공 뒤에는 새 작업을 발급해요', async () => {
        const firstPage = await import('./mailService');
        api.post.mockRejectedValueOnce(new Error('Synthetic connection loss')).mockResolvedValue({ success: true });
        await expect(firstPage.sendAdminMailDraft(endpoint, form, [], 42, 'session')).rejects.toThrow();
        vi.resetModules();
        const reloadedPage = await import('./mailService');

        await reloadedPage.sendAdminMailDraft(endpoint, form, [], 42, 'session');
        expect(sentKey(1)).toBe(sentKey(0));
        await reloadedPage.sendAdminMailDraft(endpoint, form, [], 42, 'session');
        expect(sentKey(2)).not.toBe(sentKey(0));
    });

    it('준비 중 계정이 바뀌면 메일을 보내지 않아요', async () => {
        const { sendAdminMailDraft } = await import('./mailService');
        isCurrentSession.mockReturnValue(false);

        await expect(sendAdminMailDraft(endpoint, form, [], 42, 'old-session')).rejects.toMatchObject({ name: 'AbortError' });
        expect(api.post).not.toHaveBeenCalled();
    });
});
