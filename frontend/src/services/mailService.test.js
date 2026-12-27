import { webcrypto } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import api from '../api/axios';
import { isCurrentSession } from '../api/sessionScope';

vi.mock('../api/axios', () => ({ default: { get: vi.fn(), post: vi.fn() } }));
vi.mock('../api/sessionScope', () => ({ isCurrentSession: vi.fn() }));

const endpoint = '/api/admin/mail/compose';
const form = { toEmail: 'sample@example.test', subject: '메일', body: '내용', marketing: false };
const sentKey = index => api.post.mock.calls[index][2].headers['Idempotency-Key'];

it('예전 원문과 사진을 한꺼번에 열어도 수신 조회 한도를 지키고 닫은 메일은 요청하지 않아요', async () => {
    const { loadOriginalMail, loadMailFile } = await import('./mailAttachmentService');
    const request = new AbortController();
    const cancelled = new AbortController();
    const photo = { uid: '/original/attachments/1', original: true, kind: 'image', size: 3, contentType: 'image/png' };
    api.get.mockResolvedValueOnce({}).mockResolvedValue(new Blob(['png'], { type: 'image/png' }));
    vi.useFakeTimers({ toFake: ['performance', 'setTimeout', 'clearTimeout'] });
    try {
        await loadOriginalMail(13, request.signal);
        const first = loadMailFile(photo, request.signal, true);
        const second = loadMailFile({ ...photo, uid: '/original/attachments/2' }, request.signal, true);
        const closed = loadOriginalMail(14, cancelled.signal);
        cancelled.abort();
        await expect(closed).rejects.toHaveProperty('name', 'AbortError');
        await vi.advanceTimersByTimeAsync(999);
        expect(api.get).toHaveBeenCalledTimes(2);
        await vi.advanceTimersByTimeAsync(200);
        await Promise.all([first, second]);
        expect(api.get).toHaveBeenCalledTimes(3);
    } finally {
        request.abort();
        vi.useRealTimers();
    }
});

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

    it('여러 주소는 수신자별 발송 요청으로 접수하고 응답이 유실돼도 같은 키를 사용해요', async () => {
        const { sendAdminMailDraft } = await import('./mailService');
        const { toEmail: first, ...content } = form;
        const second = 'second@example.test';
        const receipt = { batchId: webcrypto.randomUUID(), total: 2, pending: 2, localOnly: true,
            simulated: 0, sent: 0, blocked: 0, review: 0, issues: [] };
        api.post.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({})
            .mockResolvedValueOnce(receipt);
        const send = toEmail => sendAdminMailDraft(endpoint, { ...content, toEmail }, [], 42, 1);
        await expect(send(first + ', ' + second)).rejects.toThrow('offline');
        await expect(send(first + ';' + second)).rejects.toThrow('일괄 발송');
        await expect(send(first + ',' + second)).resolves.toEqual(receipt);
        expect(api.post.mock.calls[0].slice(0, 2)).toEqual(['/api/admin/mail/bulk', { ...content, recipients: [first, second] }]);
        expect(new Set([sentKey(0), sentKey(1), sentKey(2)]).size).toBe(1);
    });

    it('대량 접수 후 새로고침해도 같은 키로 조회하고 완료 뒤 새 발송만 구분해요', async () => {
        const receipt = { batchId: webcrypto.randomUUID(), total: 2, pending: 2, localOnly: true,
            simulated: 0, sent: 0, blocked: 0, review: 0, issues: [] };
        api.post.mockResolvedValue(receipt);
        const send = async () => (await import('./mailService')).sendAdminMailDraft(endpoint,
            { ...form, toEmail: 'a@example.test,b@example.test' }, [], 71, 1);
        await send();
        vi.resetModules();
        const { finishMail, trackedMail } = await import('./bulkMailProgress');
        expect(trackedMail('71').map(row => row.batchId)).toEqual([receipt.batchId]);
        expect(trackedMail('72')).toEqual([]);
        expect(sessionStorage.getItem('reserve:bulk-receipts:71')).not.toContain('@');
        await send();
        expect(sentKey(1)).toBe(sentKey(0));
        finishMail('71', receipt.batchId);
        expect(sessionStorage.getItem('reserve:bulk-receipts:71')).toBeNull();
        api.post.mockResolvedValue({ ...receipt, batchId: webcrypto.randomUUID() });
        await send();
        expect(sentKey(2)).not.toBe(sentKey(0));
    });

    it('수신자 중복·빈 주소·잘못된 주소·상한 초과는 단건으로도 보내지 않아요', async () => {
        const { sendAdminMailDraft } = await import('./mailService');
        for (const toEmail of ['A@example.test, a@example.test', 'a@example.test,', 'b; a@example.test',
            Array.from({ length: 501 }, (_, i) => i + '@example.test').join(',')]) {
            await expect(sendAdminMailDraft(endpoint, { ...form, toEmail }, [], 2, 1)).rejects.toThrow();
        }
        expect(api.post).not.toHaveBeenCalled();
    });

    it('일괄 발송도 기존 파일과 미리보기 서식을 보존해요', async () => {
        const { sendAdminMailDraft, previewMailDraft } = await import('./mailService');
        const recipients = ['a@example.test', 'b@example.test'];
        const input = { ...form, toEmail: recipients.join(', ') };
        api.post.mockResolvedValueOnce({ html: '<!DOCTYPE html><p>내용</p>' }).mockResolvedValueOnce({
            batchId: webcrypto.randomUUID(), total: 2, pending: 2, localOnly: true, simulated: 0, sent: 0, blocked: 0, review: 0, issues: [],
        });
        await previewMailDraft('/api/admin/mail/preview', input, new AbortController().signal);
        expect(api.post.mock.calls[0][1].toEmail).toEqual(recipients[0]);
        await sendAdminMailDraft(endpoint, input, [new File(['note'], '안내.txt', { type: 'text/plain' })], 42, 1);
        const [url, data] = api.post.mock.calls[1];
        expect(url).toBe('/api/admin/mail/bulk');
        expect(JSON.parse(await data.get('request').text()).recipients).toEqual(recipients);
        expect(data.get('photos').name).toBe('안내.txt');
    });

    it('같은 관리자·세션이 동시에 보낸 같은 메일은 한 번만 요청하고 이후 발송은 구분해요', async () => {
        const { sendAdminMailDraft } = await import('./mailService');
        let finish;
        api.post.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
        const send = () => sendAdminMailDraft(endpoint, { ...form }, [], 42, 3);
        const first = send();
        const second = send();
        await vi.waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
        finish({ success: true });
        await expect(Promise.all([first, second])).resolves.toEqual([{ success: true }, { success: true }]);
        expect(api.post).toHaveBeenCalledTimes(1);
        api.post.mockResolvedValue({ success: true });
        await send();
        expect(sentKey(1)).not.toBe(sentKey(0));
    });

    it('관리자와 로그인 세대가 다른 발송은 서로의 결과를 공유하지 않아요', async () => {
        const { sendAdminMailDraft } = await import('./mailService');
        api.post.mockResolvedValue({ success: true });
        await Promise.all([[42, 1], [43, 1], [42, 2]].map(([admin, epoch]) =>
            sendAdminMailDraft(endpoint, form, [], admin, epoch)));
        expect(api.post).toHaveBeenCalledTimes(3);
    });

    it('문서도 기존 멀티파트 키로 보내고 파일 이름이 바뀌면 다른 요청으로 처리해요', async () => {
        const { sendAdminMailDraft } = await import('./mailService');
        const send = name => sendAdminMailDraft(endpoint, form, [new File(['data'], name, { type: 'text/plain' })], 42, 'session');
        api.post.mockRejectedValueOnce(new Error('offline')).mockRejectedValueOnce(new Error('offline'))
            .mockResolvedValue({ success: true });
        await expect(send('첫.txt')).rejects.toThrow('offline');
        await expect(send('첫.txt')).rejects.toThrow('offline');
        await send('다른.txt');
        expect(sentKey(0)).toBe(sentKey(1));
        expect(sentKey(2)).not.toBe(sentKey(1));
        expect(api.post.mock.calls[2][1].getAll('photos').map(file => file.name)).toEqual(['다른.txt']);
    });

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
