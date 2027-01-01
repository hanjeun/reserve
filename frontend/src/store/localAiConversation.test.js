import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import api from '../api/axios';
import { streamLocalAiTurn } from '../api/localAiStream';
import * as history from '../utils/localAiHistory';
import { clearAiThread, getLocalAiConversation } from './localAiConversation';
import useAuthStore from './useAuthStore';

vi.mock('../api/localAiStream', () => ({ streamLocalAiTurn: vi.fn() }));
vi.mock('../api/axios', () => ({ default: { post: vi.fn() } }));
vi.mock('../utils/localAiHistory', () => ({
    readAiHistory: vi.fn(), writeAiTurn: vi.fn(), writeAiSearchContext: vi.fn(), deleteAiHistory: vi.fn(),
    threadKey: (memberId, threadId) => [memberId, threadId],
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

it('로컬 선택은 초안과 일반 문맥을 이어가고 로컬 답변은 외부 전송이나 재시도 저장에 섞지 않아요', async () => {
    const chat = getLocalAiConversation(7);
    const ask = async (question, result) => {
        chat.setDraft(question);
        streamLocalAiTurn.mockResolvedValueOnce(result);
        await chat.ask();
        return streamLocalAiTurn.mock.calls.at(-1)[0];
    };
    const first = await ask('얼음은 왜 떠?', { message: '물보다 밀도가 작아요.' });
    expect(first.localOnly).toBeUndefined();
    const followUp = '더 쉽게 설명해줘';
    chat.setDraft(followUp);
    chat.setEffort('local');
    expect(chat.state.getState()).toMatchObject({ draft: followUp, localOnly: true });
    expect(streamLocalAiTurn).toHaveBeenCalledTimes(1);
    const local = { message: '같은 크기라면 얼음이 가벼워요.', localExplanation: true, privateData: true };
    expect(await ask(followUp, local)).toMatchObject({
        localOnly: true, previous: { question: first.question, answer: '물보다 밀도가 작아요.' },
    });
    expect(await ask('다른 예시도 있어?', local)).toMatchObject({
        localOnly: true, previous: { question: followUp, answer: local.message },
    });
    for (const [, entry] of history.writeAiTurn.mock.calls) {
        expect(JSON.stringify(entry.requestScope ?? {})).not.toContain(local.message);
    }
    chat.setEffort('medium');
    const normal = await ask('새 질문', { message: '공개 정보' });
    expect(normal.localOnly).toBeUndefined();
    expect(normal.previous).toBeUndefined();
});

it('로컬 문맥은 회원과 문맥 설정을 지키고 개인 조회 및 중단된 요청의 모델을 보호해요', async () => {
    const chat = getLocalAiConversation(7);
    chat.setEffort('local');
    const ask = async (question, data) => {
        chat.setDraft(question);
        streamLocalAiTurn.mockResolvedValueOnce(data);
        await chat.ask();
        return streamLocalAiTurn.mock.calls.at(-1)[0];
    };
    const answer = { privateData: true, localExplanation: true, message: '가벼워서 떠요.' };
    await ask('내 예약', { privateData: true, message: '개인 예약 정보' });
    expect((await ask('얼음은 왜 떠?', answer)).previous).toBeUndefined();
    chat.setContextEnabled(false);
    expect((await ask('더 쉽게', answer)).previous).toBeUndefined();
    chat.setContextEnabled(true);
    chat.setDraft('로컬에서만 답해줘');
    streamLocalAiTurn.mockImplementationOnce((_request, { signal }) => new Promise((_, reject) =>
        signal.addEventListener('abort', () => reject(new Error('중단')))));
    const pending = chat.ask();
    await vi.waitFor(() => expect(streamLocalAiTurn).toHaveBeenCalledTimes(4));
    expect(streamLocalAiTurn.mock.calls.at(-1)[0].previous).toBeUndefined();
    chat.setEffort('high');
    expect(chat.state.getState().localOnly).toBe(true);
    await chat.cancel();
    await pending;
    chat.setEffort('medium');
    streamLocalAiTurn.mockResolvedValueOnce(answer);
    await chat.restart();
    expect(streamLocalAiTurn.mock.calls.at(-1)[0].localOnly).toBe(true);
    login(8);
    const other = getLocalAiConversation(8);
    expect(other.state.getState().localOnly).toBe(false);
    expect(other.state.getState().turns).toEqual([]);
});

it('uses only the current general question on-device and never forwards its answer as context', async () => {
    const prompt = vi.fn().mockResolvedValue('물이 증발하면서 주변의 열을 흡수해요.');
    const destroy = vi.fn();
    vi.stubGlobal('LanguageModel', { availability: async () => 'available', create: async () => ({ prompt, destroy }) });
    const chat = getLocalAiConversation(7);
    const ask = async (question, result) => {
        chat.setDraft(question);
        streamLocalAiTurn.mockResolvedValueOnce(result);
        await chat.ask();
        return chat.state.getState().turns.at(-1).answer;
    };
    await ask('내 예약', { privateData: true, message: '개인 예약' });
    const question = '물이 증발하면 시원해지는 이유를 설명해줘.';
    const fallback = { message: '기기 모델이 필요해요.', deviceExplanation: true, privateData: true };
    expect((await ask(question, fallback)).message).toContain('열을 흡수');
    expect(prompt.mock.calls[0][0]).toBe(question);
    expect(destroy).toHaveBeenCalledOnce();
    await ask('가게 검색', { message: '검색 결과' });
    expect(streamLocalAiTurn.mock.calls.at(-1)[0].previous).toBeUndefined();
    prompt.mockResolvedValueOnce('예약을 완료했어요.');
    expect((await ask(question, fallback)).message).toBe(fallback.message);
    for (const reply of ['원리를 알려 줄 수 있습니다.', '컵에 흡수되어 물이 컵에 흡수되어 물이 ', '열이 이동해요. 그래서 녹아요.']) {
        prompt.mockResolvedValueOnce(reply);
        expect((await ask(question + ' 한 문장으로.', fallback)).message).toBe(fallback.message);
    }
    vi.stubGlobal('LanguageModel', { availability: async () => 'downloadable', create: vi.fn() });
    expect((await ask(question, fallback)).message).toBe(fallback.message);
    expect(globalThis.LanguageModel.create).not.toHaveBeenCalled();
});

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

it('finds a watched slot locally, accepts one review and never creates a reservation by itself', async () => {
    const chat = getLocalAiConversation(7);
    chat.setDraft('내일 오후 7시부터 8시 사이에 이 가게 두 자리 나면 예약해줘. 예약금 없는 경우만.');
    await chat.ask(shopB.publicId);
    const current = () => chat.state.getState().turns.at(-1);
    const { id, answer: { task } } = current();
    expect(task?.kind).toBe('watch');
    chat.reviewWatchedSlot(id, { ...task }, '19:00');
    chat.reviewWatchedSlot(id, task, '20:00');
    expect(current().answer.bookingDraft).toBeUndefined();
    chat.reviewWatchedSlot(id, task, '19:30');
    chat.reviewWatchedSlot(id, task, '19:00');
    expect(current().answer.bookingDraft).toMatchObject({
        storePublicId: shopB.publicId, guests: 2, time: '19:30', zeroDepositOnly: true,
    });
    expect(api.post).not.toHaveBeenCalled();
    expect(streamLocalAiTurn).not.toHaveBeenCalled();
});

it('keeps a design permission bound to the same account and field for exactly one more request', async () => {
    const chat = getLocalAiConversation(7);
    const apply = vi.fn();
    const ask = async setting => {
        const controls = { kind: 'change', setting, value: 'dark', expiresAt: Date.now() + 40000 };
        streamLocalAiTurn.mockResolvedValueOnce({ message: '모양 변경', controls, privateData: true });
        chat.setDraft('다크 모드로 바꿔줘');
        await chat.ask();
        const id = chat.state.getState().turns.at(-1).id;
        return option => chat.resolveControls(id, controls, '적용했어요.', apply, option);
    };
    (await ask('theme'))('allow-next');
    (await ask('surface'))('use');
    expect(apply).toHaveBeenCalledTimes(1);
    (await ask('theme'))('use');
    (await ask('theme'))('use');
    expect(apply).toHaveBeenCalledTimes(2);
    (await ask('theme'))('allow-next');
    chat.revokeAppearanceGrant();
    (await ask('theme'))('use');
    expect(apply).toHaveBeenCalledTimes(3);
    (await ask('preview'))('allow-next');
    expect(chat.state.getState().appearanceGrant).toBeNull();
});

it('예약 인원만 답해도 가게와 방문일, 시각을 유지하고 오전과 오후를 구분해요', async () => {
    const chat = getLocalAiConversation(7);
    const question = '내일 reserve에 7시 반으로 예약해줘';
    const first = { keyword: 'reserve에', date: '2030-01-08', fromTime: '07:30' };
    const selected = { storePublicId: shopA.publicId, date: first.date, guests: 1, fromTime: '07:30', untilTime: '07:30' };
    streamLocalAiTurn.mockResolvedValueOnce({ message: '몇 명이 방문하시나요?', searchContext: first })
        .mockResolvedValueOnce({ message: '오전과 오후 중 언제 예약할까요?', searchContext: selected })
        .mockResolvedValueOnce({ message: '조건을 확인해 주세요.' });
    for (const text of [question, '1명', '오후']) {
        chat.setDraft(text);
        await chat.ask();
    }
    expect(streamLocalAiTurn.mock.calls[1][0]).toMatchObject({
        question: '1명', previous: { question, answer: '몇 명이 방문하시나요?' }, searchContext: first,
    });
    expect(streamLocalAiTurn.mock.calls[2][0]).toMatchObject({
        question: '오후', previous: { question: '1명', answer: '오전과 오후 중 언제 예약할까요?' }, searchContext: selected,
    });
});

it('resolves a previous public result without carrying over unrelated answers', async () => {
    const chat = getLocalAiConversation(7);
    streamLocalAiTurn.mockResolvedValueOnce({ message: '가게 두 곳', stores: [shopA, shopB], searchContext: conditions })
        .mockResolvedValueOnce({ message: '공개 안내' }).mockResolvedValueOnce({ message: '선택한 가게' });
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now());
    try {
        for (const question of ['성수 카페 찾아줘', '영업시간은?', '두 번째 가게는?']) {
            chat.setDraft(question);
            await chat.ask();
        }
    } finally { clock.mockRestore(); }
    const request = streamLocalAiTurn.mock.calls[2][0];
    expect(request.searchContext.storePublicId).toBe(shopB.publicId);
    expect(request.previous.answer).toContain(shopB.publicId);
    expect(request.previous.answer).not.toContain('공개 안내');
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

it.each(['failed', 'edited', 'leave'])('clears restored questions and preserves only an unsent draft in a retained room (%s)', async mode => {
    const chat = getLocalAiConversation(7);
    streamLocalAiTurn.mockRejectedValueOnce({ status: 429, message: '잠시 후 다시 시도해주세요.' });
    chat.setDraft('지울 질문');
    await chat.ask();
    expect(chat.state.getState().draft).toBe('지울 질문');
    if (mode !== 'failed') chat.setDraft('작성 중');
    await chat.clear({ leave: mode === 'leave' });
    expect(history.deleteAiHistory).toHaveBeenCalledWith(7, mode === 'leave' ? undefined : expect.any(Number));
    expect(chat.state.getState()).toMatchObject({ draft: mode === 'edited' ? '작성 중' : '', turns: [] });
    expect(rows.size).toBe(0);
});

it('저장된 AI 목록의 빈 대화와 중복 요청을 거르고 실패한 삭제는 재시도할 수 있어요', async () => {
    const empty = { threadId: 'saved', createdAt: 300 };
    const saved = { ...empty, question: '이전 질문' };
    expect(await clearAiThread(7, empty, false)).toBe(false);
    expect(history.deleteAiHistory).not.toHaveBeenCalled();
    let fail;
    history.deleteAiHistory.mockImplementationOnce(() => new Promise((_, reject) => { fail = reject; }));
    const pending = clearAiThread(7, saved, false);
    expect(await clearAiThread(7, saved, false)).toBe(false);
    expect(history.deleteAiHistory).toHaveBeenCalledExactlyOnceWith([7, 'saved'], 300);
    fail(new Error('offline'));
    await expect(pending).rejects.toThrow('offline');
    expect(await clearAiThread(7, saved, false)).toBe(true);
    expect(await clearAiThread(7, empty, true)).toBe(true);
    expect(history.deleteAiHistory).toHaveBeenCalledTimes(3);
    expect(history.deleteAiHistory).toHaveBeenLastCalledWith([7, 'saved'], undefined);
});

it('빈 AI 대화와 삭제 중인 대화에서 삭제를 반복하지 않고 새 문답과 나가기는 허용해요', async () => {
    const chat = getLocalAiConversation(7);
    expect(await chat.clear()).toBe(false);
    expect(history.deleteAiHistory).not.toHaveBeenCalled();
    chat.setDraft('질문');
    streamLocalAiTurn.mockResolvedValueOnce({ message: '첫 답변' });
    await chat.ask();
    let complete;
    history.deleteAiHistory.mockImplementationOnce(() => new Promise(resolve => { complete = resolve; }));
    const pending = chat.clear();
    expect(await chat.clear()).toBe(false);
    expect(history.deleteAiHistory).toHaveBeenCalledOnce();
    rows.clear();
    complete();
    expect(await pending).toBe(true);
    expect(await chat.clear()).toBe(false);
    expect(history.deleteAiHistory).toHaveBeenCalledOnce();
    chat.setDraft('새 질문');
    streamLocalAiTurn.mockResolvedValueOnce({ message: '새 답변' });
    await chat.ask();
    expect(await chat.clear()).toBe(true);
    expect(await chat.clear({ leave: true })).toBe(true);
    expect(history.deleteAiHistory).toHaveBeenCalledTimes(3);
    expect(history.deleteAiHistory).toHaveBeenLastCalledWith(7, undefined);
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

it.each([
    ['LOCATION_PROTECTED', false, true],
    ['PROVIDER_RATE', false, true], ['PROVIDER_MAINTENANCE', false, true], ['PROVIDER_PAUSED', false, true], ['PROVIDER_REQUEST', false, true],
    ['PROVIDER_RATE', true, false], ['CREDIT_GRANT_UNAVAILABLE', false, false], ['PROVIDER_CONNECTION', false, false],
    ['PROVIDER_RESPONSE', false, false], ['PROVIDER_UNAVAILABLE', false, false], ['MODEL_TIMEOUT', false, false],
])('AI 오류 %s의 답변 수신 여부(%s)에 따라 직접 다시 보낼 때만 요청 ID를 결정해요', async (code, partial, fresh) => {
    const chat = getLocalAiConversation(7);
    chat.setDraft('내용을 설명해줘');
    streamLocalAiTurn.mockImplementationOnce(async (_payload, { onDelta }) => {
        if (partial) onDelta('첫 줄');
        throw Object.assign(new Error('요청을 처리하지 못했어요.'), { status: 503, data: { code } });
    }).mockResolvedValueOnce({ message: '답변이에요.' });
    await chat.ask();
    const first = chat.state.getState().turns[0];
    expect(first).toMatchObject({ error: '요청을 처리하지 못했어요.', partialText: partial ? '첫 줄' : '' });
    expect(streamLocalAiTurn).toHaveBeenCalledOnce();
    expect(chat.state.getState().draft).toBe('내용을 설명해줘');
    await chat.ask();
    expect(streamLocalAiTurn.mock.calls[1][0].requestId !== first.id).toBe(fresh);
    expect(chat.state.getState().turns).toMatchObject([{ id: first.id, answer: { message: '답변이에요.' } }]);
});

it.each([
    [{ status: 403 }, '권한'], [{ status: 400 }, '질문이나 대화'], [{ status: 503 }, '답변을 완료'],
    [{ status: 503, isServiceAdmissionRequired: true }, '입장'], [{ status: 429, isOverloadRateLimited: true }, '요청이 몰려'],
])('알 수 없는 메시지를 그대로 노출하지 않고 상태에 맞춰 안내해요 (%j)', async (failure, expected) => {
    const chat = getLocalAiConversation(7);
    streamLocalAiTurn.mockRejectedValueOnce({ ...failure, message: 'untrusted detail', data: { code: 'UNKNOWN' } });
    chat.setDraft('질문');
    await chat.ask();
    expect(chat.state.getState().turns[0].error).toContain(expected);
    expect(chat.state.getState().turns[0].error).not.toContain('untrusted');
    expect(streamLocalAiTurn).toHaveBeenCalledOnce();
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
