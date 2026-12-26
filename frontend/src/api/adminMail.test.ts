import { beforeEach, expect, it, vi } from 'vitest';
import { readMailPage, readMailThread } from './adminMail';

const get = vi.hoisted(() => vi.fn());
vi.mock('./axios', () => ({ default: { get } }));
beforeEach(() => get.mockReset());

const page = { received: true, page: 2, size: 20, search: '  예약  ', signal: new AbortController().signal };
const thread = { received: true, id: 42, page: 0, signal: page.signal };

it.each([
    [true, false, '/api/inquiries/admin/all'],
    [true, true, '/api/inquiries/admin/all'],
    [false, false, '/api/admin/mail/sent'],
] as const)('validates only the requested summary page and excludes bodies from the cache (%s, %s)', async (received, siteInquiries, url) => {
    const row = received
        ? { id: 42, title: '문의', contentPreview: '요약', status: 'ANSWERED', inboundEmail: !siteInquiries }
        : { id: 42, subject: '답장', bodyPreview: '요약', toEmail: 'test@example.test' };
    const raw = { ...row, answer: '답변', content: '문의 본문', body: '발신 본문', html: '<p>서식</p>', attachments: [1] };
    get.mockResolvedValueOnce({ content: [raw], page: { totalElements: 300_000 }, totalElements: 1 });
    const result = await readMailPage({ ...page, received, siteInquiries });
    expect(result).toEqual({ mails: [row], totalElements: 300_000 });
    expect(raw.content).toBe('문의 본문');
    expect(get).toHaveBeenCalledExactlyOnceWith(url, {
        signal: page.signal, params: { summary: true, search: '예약', page: 1, size: 20,
            ...(received && { source: siteInquiries ? 'SITE' : 'EMAIL' }) },
    });
});

it('keeps legacy bodies and pagination when previews are unavailable', async () => {
    const old = { id: 42, memberEmail: null, content: '예전 문의', answer: '예전 답변' };
    get.mockResolvedValueOnce({ content: [old], totalElements: 1 });
    expect(await readMailPage({ ...page, search: '  ' })).toEqual({ mails: [old], totalElements: 1 });
    expect(get.mock.lastCall?.[1].params).not.toHaveProperty('search');
    get.mockResolvedValueOnce({ content: [old], totalElements: 1 });
    expect(await readMailThread(thread)).toEqual({ messages: [], hasMore: false });
    const sent = { id: 42, subject: '발신', body: '예전 발신 내용' };
    get.mockResolvedValueOnce({ content: [sent], totalElements: 1 });
    expect(await readMailPage({ ...page, received: false })).toEqual({ mails: [sent], totalElements: 1 });
});

it('preserves direction, order, nullable legacy answer ids and attachment metadata across pages', async () => {
    const messages = [
        { id: 42, received: true, subject: '문의', text: '동일 본문', html: '<p>서식</p>', status: 'PENDING',
            attachments: [{ id: 15, filename: '안내.png', contentType: 'image/png', size: 300, contentId: 'photo' }] },
        { id: 42, received: false, subject: 'Re: 문의', text: '동일 본문', at: null, status: null },
        { id: null, received: false, subject: '이전 답변', text: '별도 ID 없음' },
    ];
    get.mockResolvedValueOnce({ messages, hasMore: true });
    expect(await readMailThread({ ...thread, page: 3, received: false })).toEqual({ messages, hasMore: true });
    expect(get).toHaveBeenCalledExactlyOnceWith('/api/admin/mail/sent/42/thread', { params: { page: 3 }, signal: page.signal });
});

it.each([
    { content: [{ id: Number.MAX_SAFE_INTEGER + 1 }] },
    { content: [{ id: '42' }] },
    { content: [{ id: 42, status: 'INVALID' }] },
    { content: [], page: { totalElements: -1 } },
    { content: Array.from({ length: 21 }, (_, index) => ({ id: index + 1 })) },
])('does not cache invalid or oversized mail summaries', async malformed => {
    get.mockResolvedValueOnce(malformed);
    await expect(readMailPage(page)).rejects.toThrow('메일 목록을 확인할 수 없어요.');
});

it.each([
    { messages: [{ received: true, id: null }] },
    { messages: [{ received: 'false', id: 42 }] },
    { messages: [{ received: false, id: -1 }] },
    { messages: null, content: [] },
    { messages: [{ id: 42, received: true, attachments: [{ filename: '파일' }] }] },
])('rejects ambiguous mail targets instead of falling back to the old body', async malformed => {
    get.mockResolvedValueOnce(malformed);
    await expect(readMailThread(thread)).rejects.toThrow('확인할 수 없어요.');
});

it('keeps access denial and cancellation intact', async () => {
    const denied = Object.assign(new Error('Forbidden'), { status: 403 });
    get.mockRejectedValueOnce(denied);
    await expect(readMailThread(thread)).rejects.toBe(denied);
    const controller = new AbortController();
    get.mockImplementationOnce(async () => {
        controller.abort();
        return { messages: [] };
    });
    await expect(readMailThread({ ...thread, signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
    await expect(readMailPage({ ...page, signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
    await expect(readMailThread({ ...thread, id: 0 })).rejects.toThrow('메일 번호');
    expect(get).toHaveBeenCalledTimes(2);
});
