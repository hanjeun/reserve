import { afterEach, expect, it, vi } from 'vitest';
import { deviceRoomReply, draftRoomReply, roomReplyContext, sameReplyContext } from './roomReply';

const rows = [
    { id: 8, senderRole: 'MEMBER', content: '토요일로 바꾸고 싶어요.' },
    { id: 9, senderRole: 'OWNER', content: '몇 분이세요?' },
    { id: 10, senderRole: 'MEMBER', content: '두 명이요. 오후 3시 가능할까요?' },
];
const context = roomReplyContext(rows, 'OWNER');
afterEach(() => vi.unstubAllGlobals());

it('combines time, party size and earlier day without confirming a reservation', () => {
    const reply = draftRoomReply(context, 'owner');
    expect(reply).toContain('토요일 오후 3시 두 명');
    expect(reply).not.toMatch(/확정|완료/);
    expect(draftRoomReply(roomReplyContext(rows, 'MEMBER'), 'direct')).toBe('');
    expect(sameReplyContext(context, roomReplyContext(rows.slice(1), 'OWNER'))).toBe(false);
    expect(sameReplyContext(context, roomReplyContext(rows, 'OWNER'))).toBe(true);
});
it.each(['hidden', 'expired', 'retracted', 'fileUrl', 'imageUrl', 'pending'])('stops at %s without using earlier text', flag => {
    const limited = roomReplyContext([rows[0], { ...rows[1], [flag]: true }, rows[2]], 'OWNER');
    expect(limited).toHaveLength(1);
    expect(draftRoomReply(limited, 'owner')).not.toContain('토요일');
    expect(roomReplyContext([{ ...rows[0], [flag]: true }], 'OWNER')).toHaveLength(0);
});
it('never starts a download, forwards sensitive data or uses a remote fallback', async () => {
    const create = vi.fn();
    const availability = vi.fn().mockResolvedValue('downloadable');
    vi.stubGlobal('LanguageModel', { availability, create });
    vi.stubGlobal('fetch', vi.fn());
    const signal = new AbortController().signal;
    expect(await deviceRoomReply(context, 'direct', signal)).toBeNull();
    const sensitive = roomReplyContext([{ ...rows[0], content: '인증번호를 보내 주세요.' }], 'OWNER');
    expect(await deviceRoomReply(sensitive, 'direct', signal)).toBeNull();
    expect(draftRoomReply(sensitive, 'owner')).toBe('');
    expect(availability).toHaveBeenCalledOnce();
    expect(create).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
});
it('uses only the last six visible messages with a fresh on-device session and destroys it', async () => {
    const context = roomReplyContext(Array.from({ length: 8 }, (_, i) => ({ ...rows[0], id: i + 1, content: '내용' + i })), 'OWNER');
    const prompt = vi.fn().mockResolvedValueOnce('일정을 확인해 볼게요.').mockResolvedValueOnce('예약이 확정됐어요.');
    const destroy = vi.fn();
    vi.stubGlobal('LanguageModel', { availability: async () => 'available', create: async () => ({ prompt, destroy }) });
    const signal = new AbortController().signal;
    expect(await deviceRoomReply(context, 'owner', signal)).toBe('일정을 확인해 볼게요.');
    expect(JSON.parse(prompt.mock.calls[0][0])).toHaveLength(6);
    expect(prompt.mock.calls[0][0]).not.toContain('내용1');
    expect(await deviceRoomReply(context, 'owner', signal)).toBeNull();
    expect(destroy).toHaveBeenCalledTimes(2);
});
it('discards a late answer after cancellation', async () => {
    const controller = new AbortController();
    const destroy = vi.fn();
    vi.stubGlobal('LanguageModel', { availability: async () => 'available',
        create: async () => ({ prompt: async () => { controller.abort(); return '늦은 답장'; }, destroy }) });
    expect(await deviceRoomReply(context, 'direct', controller.signal)).toBeNull();
    expect(destroy).toHaveBeenCalledOnce();
});
