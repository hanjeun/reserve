import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import api from '../api/axios';
import { streamLocalAiTurn } from '../api/localAiStream';
import * as history from '../utils/localAiHistory';
import { getLocalAiConversation } from './localAiConversation';
import useAuthStore from './useAuthStore';

vi.mock('../api/localAiStream', () => ({ streamLocalAiTurn: vi.fn() }));
vi.mock('../api/axios', () => ({ default: { post: vi.fn() } }));
vi.mock('../utils/localAiHistory', () => ({
    readAiHistory: vi.fn(), writeAiTurn: vi.fn(), writeAiSearchContext: vi.fn(), deleteAiHistory: vi.fn(),
}));

const shopA = { name: '첫 가게', publicId: '73cb608b-1616-4be7-b407-5e73fde20b96' };
const shopB = { name: '둘째 가게', publicId: '2600f007-9f9d-43a8-8f12-f9b9ddf5aa57' };
const conditions = { keyword: '카페', region: '성수', date: '2026-12-05', fromTime: '11:30', untilTime: '14:30', guests: 2 };
const login = id => useAuthStore.getState().login({ id, role: 'ADMIN' });
const snapshot = value => structuredClone(value);
let rows;
let contexts;
let channel;

beforeEach(() => {
    vi.resetAllMocks();
    localStorage.removeItem('reserve:local-ai-context:7');
    localStorage.removeItem('reserve:local-ai-context:8');
    rows = new Map();
    contexts = new Map();
    login(7);
    vi.stubGlobal('indexedDB', {});
    vi.stubGlobal('BroadcastChannel', class {
        constructor() { channel = this; }
        postMessage() {}
        close() {}
    });
    api.post.mockResolvedValue(null);
    history.readAiHistory.mockImplementation(async (member, before, activeId) => {
        const order = (a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id);
        const all = [...rows.values()].filter(row => row.member === member && (!before || order(row, before) < 0)).sort(order);
        return snapshot({ turns: all.slice(-20), hasOlder: all.length > 20, context: contexts.get(member),
            ...(activeId ? { activeExists: rows.get(activeId)?.member === member } : {}) });
    });
    history.writeAiTurn.mockImplementation(async (member, turn, create) => {
        if (!create && !rows.has(turn.id)) return false;
        rows.set(turn.id, { ...snapshot(turn), member });
        return true;
    });
    history.writeAiSearchContext.mockImplementation(async (member, turnId, entry, expected) => {
        if (!rows.has(turnId) || (expected !== undefined && (contexts.get(member)?.revision ?? null) !== expected)) return false;
        contexts.set(member, snapshot(entry));
        return true;
    });
    history.deleteAiHistory.mockImplementation(async member => {
        for (const [id, row] of rows) if (row.member === member) rows.delete(id);
        contexts.delete(member);
    });
});
afterEach(() => { login(99); vi.unstubAllGlobals(); });

it('runs only the current confirmed setting once and rejects old, expired and signed-out actions', async () => {
    const chat = getLocalAiConversation(7);
    const apply = vi.fn();
    const request = async expiresAt => {
        const controls = { kind: 'change', setting: 'theme', value: 'dark', expiresAt };
        streamLocalAiTurn.mockResolvedValueOnce({ message: '바꿀까요?', privateData: true, controls });
        chat.setDraft('다크 모드로 바꿔줘');
        await chat.ask();
        const { id } = chat.state.getState().turns.at(-1);
        return () => chat.resolveControls(id, controls, '설정을 변경했어요.', apply);
    };
    const expired = await request(Date.now() - 10);
    expired();
    const cancelled = await request(Date.now() + 300000);
    const turn = chat.state.getState().turns.at(-1);
    chat.resolveControls(turn.id, turn.answer.controls, '설정을 그대로 뒀어요.');
    cancelled();
    const old = await request(Date.now() + 300000);
    const confirm = await request(Date.now() + 300000);
    old();
    expect(apply).not.toHaveBeenCalled();
    confirm();
    confirm();
    expect(apply).toHaveBeenCalledTimes(1);
    const previousUser = await request(Date.now() + 300000);
    login(8);
    previousUser();
    expect(apply).toHaveBeenCalledTimes(1);
});

it('keeps standalone questions out of later context and applies the preference only to that member', async () => {
    const chat = getLocalAiConversation(7);
    streamLocalAiTurn.mockResolvedValueOnce({ message: '공개 검색 결과', stores: [shopA], searchContext: conditions })
        .mockResolvedValueOnce({ message: '이번에만 보여줄 결과', stores: [shopB], searchContext: { region: '서초' } })
        .mockResolvedValueOnce({ message: '이어지는 답변' });
    chat.setDraft('성수 가게');
    await chat.ask();
    await chat.selectStore(shopA);
    chat.setContextEnabled(false);
    chat.setDraft('별개의 질문');
    await chat.ask(shopB.publicId);
    const standalone = streamLocalAiTurn.mock.calls[1][0];
    expect(standalone).toMatchObject({ question: '별개의 질문', shareWithAi: true });
    for (const key of ['previous', 'searchContext', 'currentStorePublicId']) expect(standalone).not.toHaveProperty(key);
    expect(chat.state.getState().turns.at(-1)).toMatchObject({ standalone: true, answer: { searchContext: null } });
    login(8);
    expect(getLocalAiConversation(8).state.getState().contextEnabled).toBe(true);
    login(7);
    const reopened = getLocalAiConversation(7);
    expect(reopened.state.getState().contextEnabled).toBe(false);
    reopened.setContextEnabled(true);
    reopened.setDraft('아까 고른 곳은?');
    await reopened.ask();
    expect(streamLocalAiTurn.mock.calls[2][0]).toMatchObject({
        previous: { question: '성수 가게' }, searchContext: { ...conditions, storePublicId: shopA.publicId },
    });
    expect(JSON.stringify(streamLocalAiTurn.mock.calls[2][0])).not.toContain('별개의 질문');
});

it('keeps earlier availability in the transcript and sends only conditions and public store references on a follow-up', async () => {
    const chat = getLocalAiConversation(7);
    const selected = { ...conditions, storePublicId: shopB.publicId };
    const priorMessage = '예약 가능 시간은 12:15, 13:45예요.';
    streamLocalAiTurn.mockResolvedValueOnce({ message: priorMessage, searchContext: selected,
        stores: [{ ...shopB, availability: { available: true, times: ['12:15', '13:45'] } }] })
        .mockResolvedValueOnce({ message: '다시 조회했어요.' });
    chat.setDraft('이 가게 두 명 자리 있어?');
    await chat.ask();
    chat.setDraft('그럼 3명은?');
    await chat.ask();
    const followUp = streamLocalAiTurn.mock.calls[1][0];
    expect(followUp.searchContext).toEqual(selected);
    expect(followUp.previous.availabilityLookup).toBe(true);
    expect(followUp.previous.answer).toContain(shopB.publicId);
    expect(followUp.previous.answer).not.toMatch(/12:15|13:45/);
    expect(chat.state.getState().turns[0].answer.message).toBe(priorMessage);
});

it('omits a private tool result from model context after restoring the transcript', async () => {
    const chat = getLocalAiConversation(7);
    streamLocalAiTurn.mockResolvedValueOnce({ message: '최근 저장한 관심 가게예요.', stores: [shopA], privateData: true })
        .mockResolvedValueOnce({ message: '다른 방법도 알려드릴게요.' });
    chat.setDraft('내 관심 가게 보여줘');
    await chat.ask();
    expect([...rows.values()].at(-1).answer.privateData).toBe(true);

    login(8);
    login(7);
    const restored = getLocalAiConversation(7);
    restored.setDraft('다른 방법도 알려줘');
    await restored.ask();
    const [followUp] = streamLocalAiTurn.mock.calls[1];
    expect(followUp).not.toHaveProperty('previous');
    expect(JSON.stringify(followUp)).not.toContain(shopA.publicId);
});

it('drops an idle booking lookup context before sending the next question', async () => {
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
    try {
        const chat = getLocalAiConversation(7);
        streamLocalAiTurn.mockResolvedValueOnce({ message: '11:00에 예약할 수 있어요.',
            searchContext: { ...conditions, storePublicId: shopA.publicId },
            stores: [{ ...shopA, availability: { times: ['11:00'] } }] })
            .mockResolvedValueOnce({ message: '가게와 날짜를 알려주세요.' });
        chat.setDraft('가능 시간 알려줘');
        await chat.ask();
        clock.mockReturnValue(now + 31 * 60_000);
        chat.setDraft('11시로 예약해줘');
        await chat.ask();
        const [payload] = streamLocalAiTurn.mock.calls[1];
        expect(payload).not.toHaveProperty('searchContext');
        expect(payload).not.toHaveProperty('previous');
    } finally { clock.mockRestore(); }
});

it('honors a context preference changed in another tab while a request is waiting for storage', async () => {
    const chat = getLocalAiConversation(7);
    let releaseSave;
    history.writeAiTurn.mockImplementationOnce(() => new Promise(resolve => { releaseSave = resolve; }));
    streamLocalAiTurn.mockResolvedValueOnce({ message: '따로 보낸 답변' });
    chat.setDraft('이 질문만');
    const pending = chat.ask(shopA.publicId);
    await vi.waitFor(() => expect(releaseSave).toBeTypeOf('function'));
    const key = 'reserve:local-ai-context:7';
    localStorage.setItem(key, 'false');
    window.dispatchEvent(new StorageEvent('storage', { key, storageArea: localStorage }));
    expect(chat.state.getState().contextEnabled).toBe(false);
    releaseSave(true);
    await pending;
    const [payload] = streamLocalAiTurn.mock.calls[0];
    for (const field of ['previous', 'searchContext', 'currentStorePublicId']) expect(payload).not.toHaveProperty(field);
    expect(history.writeAiTurn.mock.lastCall[1]).toMatchObject({ standalone: true });
});

it.each([true, false])('uses the narrower context choice when regenerating a stopped turn (started with context %s)', async startedWithContext => {
    const chat = getLocalAiConversation(7);
    streamLocalAiTurn.mockResolvedValueOnce({ message: '이전 결과', stores: [shopA], searchContext: conditions });
    chat.setDraft('첫 검색');
    await chat.ask();
    await chat.selectStore(shopA);
    chat.setContextEnabled(startedWithContext);
    let finish;
    streamLocalAiTurn.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    chat.setDraft('이어지는 질문');
    const pending = chat.ask(shopA.publicId);
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    await chat.cancel();
    finish({ message: '늦게 도착한 답' });
    await pending;
    chat.setContextEnabled(!startedWithContext);
    streamLocalAiTurn.mockResolvedValueOnce({ message: '다시 생성한 답' });
    await chat.restart(shopB.publicId);
    const [payload] = streamLocalAiTurn.mock.lastCall;
    expect(payload.question).toBe('이어지는 질문');
    for (const key of ['previous', 'searchContext', 'currentStorePublicId']) expect(payload).not.toHaveProperty(key);
});

it('restores a stopped answer with its original page and search while keeping a later selection', async () => {
    const first = getLocalAiConversation(7);
    first.open();
    streamLocalAiTurn.mockResolvedValueOnce({ message: '가게 목록', stores: [shopA, shopB],
        searchContext: { ...conditions, name: '넣지 않을 이름', address: '넣지 않을 주소', reservations: [{ id: 3 }] } });
    first.setDraft('가게 찾아줘');
    await first.ask();
    await first.selectStore(shopA);
    const original = { ...conditions, storePublicId: shopA.publicId };
    expect(first.state.getState().searchContext).toEqual(original);
    let finish;
    streamLocalAiTurn.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    first.setDraft('이 가게에 가능한 시간은?');
    const sending = first.ask(shopA.publicId);
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    const [payload, events] = streamLocalAiTurn.mock.calls[1];
    expect(payload.searchContext).toEqual(original);
    const writesBeforeDeltas = history.writeAiTurn.mock.calls.length;
    for (const delta of ['오전 ', '시간을 ', '확인']) events.onDelta(delta);
    expect(history.writeAiTurn).toHaveBeenCalledTimes(writesBeforeDeltas);
    await first.selectStore(shopB);
    const oldPage = snapshot({ turns: [...rows.values()], hasOlder: false, activeExists: true, context: contexts.get(7) });
    let finishOldRead;
    history.readAiHistory.mockImplementationOnce(() => new Promise(resolve => { finishOldRead = resolve; }));
    first.open();
    await first.cancel();
    finishOldRead(oldPage);
    await Promise.resolve();
    expect(first.state.getState().turns.at(-1)).toMatchObject({ stopped: true, partialText: '오전 시간을 확인' });
    events.onDelta('도착한 늦은 조각');
    finish({ message: '늦은 완료', searchContext: original });
    await sending;
    login(8);
    const other = getLocalAiConversation(8);
    other.open();
    await vi.waitFor(() => expect(other.state.getState().historyLoading).toBe(false));
    expect(other.state.getState()).toMatchObject({ turns: [], searchContext: null });
    login(7);
    const restored = getLocalAiConversation(7);
    restored.open();
    await vi.waitFor(() => expect(restored.state.getState().historyLoading).toBe(false));
    expect(restored.state.getState().turns.at(-1)).toMatchObject({ stopped: true, partialText: '오전 시간을 확인' });
    const selected = { ...conditions, storePublicId: shopB.publicId };
    expect(restored.state.getState().searchContext).toEqual(selected);
    streamLocalAiTurn.mockResolvedValueOnce({ message: '했어요.', searchContext: original });
    await restored.restart(shopB.publicId);
    expect(streamLocalAiTurn.mock.calls[2][0]).toMatchObject({ question: payload.question,
        currentStorePublicId: shopA.publicId, searchContext: original, previous: payload.previous, resumeText: '오전 시간을 확인' });
    expect(streamLocalAiTurn.mock.calls[2][0].requestId).not.toBe(payload.requestId);
    expect([...rows.values()]).toHaveLength(2);
    expect(rows.get(payload.requestId)).toMatchObject({ answer: { message: '오전 시간을 확인했어요.' } });
    expect(restored.state.getState().searchContext).toEqual(selected);
    streamLocalAiTurn.mockResolvedValueOnce({ message: '조건 초기화', searchContext: {} });
    restored.setDraft('새 검색');
    await restored.ask(shopB.publicId);
    expect(streamLocalAiTurn.mock.calls[3][0]).toMatchObject({ currentStorePublicId: shopB.publicId, searchContext: selected });
    expect(restored.state.getState().searchContext).toBeNull();
    await restored.clear();
    expect(contexts.has(7)).toBe(false);
});

it('continues the same row when the first stop and continue happen before browser storage is ready', async () => {
    const chat = getLocalAiConversation(7);
    let finishRead;
    history.readAiHistory.mockImplementationOnce(() => new Promise(resolve => { finishRead = resolve; }));
    streamLocalAiTurn.mockResolvedValueOnce({ message: '처음 표시하는 답변' });
    chat.setDraft('첫 질문');
    const sending = chat.ask();
    const stopped = chat.cancel();
    const id = chat.state.getState().turns[0].id;
    const continuing = chat.restart();
    finishRead({ turns: [], hasOlder: false });
    await Promise.all([sending, stopped, continuing]);
    expect(streamLocalAiTurn).toHaveBeenCalledOnce();
    expect(streamLocalAiTurn.mock.lastCall[0]).toMatchObject({ question: '첫 질문' });
    expect(streamLocalAiTurn.mock.lastCall[0]).not.toHaveProperty('resumeText');
    expect(streamLocalAiTurn.mock.lastCall[0].requestId).not.toBe(id);
    expect([...rows.values()]).toEqual([expect.objectContaining({ id, answer: { message: '처음 표시하는 답변', searchContext: null } })]);
});

it('keeps the continue action and received text when a continuation is interrupted again', async () => {
    const chat = getLocalAiConversation(7);
    let finishFirst;
    let finishSecond;
    streamLocalAiTurn.mockImplementationOnce(() => new Promise(resolve => { finishFirst = resolve; }))
        .mockImplementationOnce(() => new Promise(resolve => { finishSecond = resolve; }))
        .mockRejectedValueOnce({ status: 429, data: { code: 'LOCAL_MINUTE' }, message: '잠시 후 다시 시도해주세요.' })
        .mockResolvedValueOnce({ message: '어요.' });
    chat.setDraft('하나의 질문');
    const sending = chat.ask();
    await vi.waitFor(() => expect(finishFirst).toBeTypeOf('function'));
    const [first, firstEvents] = streamLocalAiTurn.mock.calls[0];
    firstEvents.onDelta('한 문장을');
    await chat.cancel();
    finishFirst({ message: '이전 연결은 끝났어요.' });
    await sending;
    const continuing = chat.restart();
    await vi.waitFor(() => expect(finishSecond).toBeTypeOf('function'));
    const [second, secondEvents] = streamLocalAiTurn.mock.calls[1];
    expect(second.resumeText).toBe('한 문장을');
    secondEvents.onDelta(' 쓰고 있');
    await chat.cancel();
    finishSecond({ message: '이 연결도 끝났어요.' });
    await continuing;
    expect(api.post).toHaveBeenLastCalledWith(`/api/ai/turns/${second.requestId}/stop`, {});
    expect(second.requestId).not.toBe(first.requestId);
    await chat.restart();
    expect(chat.state.getState()).toMatchObject({ draft: '', turns: [{ stopped: true,
        partialText: '한 문장을 쓰고 있', error: '잠시 후 다시 시도해주세요.' }] });
    await chat.restart();
    expect(streamLocalAiTurn.mock.lastCall[0].resumeText).toBe('한 문장을 쓰고 있');
    expect([...rows.values()]).toEqual([expect.objectContaining({
        id: first.requestId, answer: { message: '한 문장을 쓰고 있어요.', searchContext: null },
    })]);
});

it('uses a result’s own search conditions when selecting it after a different search', async () => {
    const chat = getLocalAiConversation(7);
    streamLocalAiTurn.mockResolvedValueOnce({ message: '결과', stores: [shopA], searchContext: conditions })
        .mockResolvedValueOnce({ message: '다음 결과', stores: [shopB], searchContext: {
            date: '2026-02-31', region: '긴'.repeat(90), fromTime: '25:00', guests: 2_147_483_648,
        } });
    chat.setDraft('첫 검색');
    await chat.ask();
    chat.setDraft('다른 검색');
    await chat.ask();
    expect(chat.state.getState().searchContext).toEqual({ region: '긴'.repeat(80) });
    await chat.selectStore(shopA);
    expect(chat.state.getState().searchContext).toEqual({ ...conditions, storePublicId: shopA.publicId });
});

it('retries a confirmed rate limit with a fresh request while protecting an unconfirmed retry', async () => {
    const chat = getLocalAiConversation(7);
    streamLocalAiTurn.mockRejectedValueOnce({
        status: 429, message: '18초 뒤에 다시 보낼 수 있어요.', data: { code: 'PROVIDER_MINUTE', retryAfterSeconds: 18 },
    }).mockRejectedValueOnce(Object.assign(new Error(), { isResponseUnconfirmed: true }))
        .mockResolvedValueOnce({ message: '가게 등록 방법이에요.' })
        .mockResolvedValueOnce({ message: '입점을 제안할 수 있어요.' });
    chat.setDraft('가게 등록');
    await chat.ask();
    const row = chat.state.getState().turns[0];
    expect(row.error).toContain('18초');
    await chat.ask();
    const retryId = streamLocalAiTurn.mock.calls[1][0].requestId;
    expect(retryId).not.toBe(row.id);
    await chat.ask();
    expect(streamLocalAiTurn.mock.calls[2][0].requestId).toBe(retryId);
    expect(chat.state.getState().turns.map(turn => turn.id)).toEqual([row.id]);
    chat.setDraft('아니요 저는 손님으로 제안하려고요');
    await chat.ask();
    expect(streamLocalAiTurn.mock.calls[3][0].requestId).not.toBe(retryId);
    expect(chat.state.getState().turns).toHaveLength(2);
});

it('keeps the last received text on an interrupted stream and reuses its ID for a manual retry', async () => {
    const chat = getLocalAiConversation(7);
    chat.setDraft('끊어질 질문');
    streamLocalAiTurn.mockImplementationOnce(async (_payload, { onDelta }) => {
        onDelta('처음 받은 답변');
        throw Object.assign(new Error('interrupted'), { isResponseUnconfirmed: true });
    }).mockRejectedValueOnce({ status: 409, data: { code: 'TURN_DUPLICATE' }, message: '이미 접수한 요청이에요.' })
        .mockRejectedValueOnce({ status: 409, data: { code: 'TURN_DUPLICATE' }, message: '이미 접수한 요청이에요.' });
    await chat.ask();
    const original = chat.state.getState().turns[0];
    expect(original).toMatchObject({ partialText: '처음 받은 답변', error: '연결이 끊겨 답변을 끝까지 받지 못했어요.' });
    expect(streamLocalAiTurn).toHaveBeenCalledOnce();
    expect(chat.state.getState().draft).toBe('끊어질 질문');
    await chat.ask();
    expect(streamLocalAiTurn.mock.calls[1][0].requestId).toBe(original.id);
    await chat.ask();
    expect(streamLocalAiTurn.mock.calls[2][0].requestId).toBe(original.id);
    expect(chat.state.getState().turns).toEqual([expect.objectContaining({ id: original.id, partialText: '처음 받은 답변' })]);
});

it('loads recent AI history with exclusive pages, retains the expanded range and ignores a deleted pending page', async () => {
    for (let i = 0; i < 46; i++) {
        const id = String(i).padStart(2, '0');
        rows.set(id, { member: 7, id, createdAt: 100 + Math.floor(i / 4), question: id });
    }
    const chat = getLocalAiConversation(7);
    chat.open();
    await vi.waitFor(() => expect(chat.state.getState().historyLoading).toBe(false));
    expect(chat.state.getState().turns.map(turn => turn.id)).toEqual(Array.from({ length: 20 }, (_, i) => String(i + 26)));
    expect(chat.state.getState().hasOlder).toBe(true);
    await Promise.all([chat.loadOlder(), chat.loadOlder()]);
    expect(history.readAiHistory.mock.calls[1]).toEqual([7, { createdAt: 106, id: '26' }]);
    expect(chat.state.getState().turns).toHaveLength(40);
    rows.set('new', { member: 7, id: 'new', createdAt: 120, question: '새 질문' });
    channel.onmessage({ data: 'changed' });
    await vi.waitFor(() => expect(chat.state.getState().turns).toHaveLength(41));
    let older;
    history.readAiHistory.mockImplementationOnce(() => new Promise(resolve => { older = resolve; }));
    const pending = chat.loadOlder();
    expect(chat.state.getState().loadingOlder).toBe(true);
    await chat.clear();
    older({ turns: [{ id: 'stale', createdAt: 99, question: '삭제한 이전 질문' }], hasOlder: false });
    await pending;
    expect(chat.state.getState()).toMatchObject({ turns: [], loadingOlder: false, hasOlder: false, searchContext: null });
});

it('recognizes a deleted active turn on reopening a tab that missed the deletion broadcast', async () => {
    const chat = getLocalAiConversation(7);
    chat.open();
    let finish;
    streamLocalAiTurn.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    chat.setDraft('지워질 질문');
    const pending = chat.ask();
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    const [, { onDelta, signal }] = streamLocalAiTurn.mock.calls[0];
    onDelta('받은 일부');
    rows.clear();
    chat.open();
    await vi.waitFor(() => expect(signal.aborted).toBe(true));
    finish({ message: '삭제 뒤의 완료' });
    await pending;
    expect(chat.state.getState()).toMatchObject({ turns: [], pendingId: null, phase: null });
    expect(api.post).toHaveBeenCalledOnce();
});

it('checks the active row beyond the latest 20 and ignores a history read started before the request', async () => {
    const chat = getLocalAiConversation(7);
    chat.open();
    await vi.waitFor(() => expect(chat.state.getState().historyLoading).toBe(false));
    let finishRead;
    history.readAiHistory.mockImplementationOnce(() => new Promise(resolve => { finishRead = resolve; }));
    chat.open();
    let finishStream;
    streamLocalAiTurn.mockImplementationOnce(() => new Promise(resolve => { finishStream = resolve; }));
    chat.setDraft('계속 진행할 질문');
    const sending = chat.ask();
    await vi.waitFor(() => expect(finishStream).toBeTypeOf('function'));
    const [{ requestId }, { signal }] = streamLocalAiTurn.mock.calls[0];
    finishRead({ turns: [], hasOlder: false });
    await Promise.resolve();
    expect(signal.aborted).toBe(false);
    const start = rows.get(requestId).createdAt;
    for (let i = 1; i <= 25; i++) {
        const id = 'new-' + i;
        rows.set(id, { id, member: 7, createdAt: start + i, question: id });
    }
    channel.onmessage({ data: 'changed' });
    await vi.waitFor(() => expect(chat.state.getState().hasOlder).toBe(true));
    expect(chat.state.getState().turns).toHaveLength(21);
    expect(chat.state.getState().pendingId).toBe(requestId);
    expect(signal.aborted).toBe(false);
    rows.delete(requestId);
    chat.open();
    await vi.waitFor(() => expect(signal.aborted).toBe(true));
    finishStream({ message: '삭제 후 완료' });
    await sending;
    expect(chat.state.getState().turns).toHaveLength(20);
    expect(chat.state.getState().turns.some(turn => turn.id === requestId)).toBe(false);
});
