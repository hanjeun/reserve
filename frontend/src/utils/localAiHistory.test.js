import { expect, it, vi } from 'vitest';
import { deleteAiHistory, hasAiHistory, persistableAiTurn, readAiThreads, threadKey, writeAiSearchContext, writeAiTurn } from './localAiHistory';
import * as database from './localDraftDatabase';

it.each(['legacy', 'selected'])('retains only the empty %s room until leaving or writing a new turn', async id => {
    const key = threadKey(7, id);
    const marker = [[7], id];
    const contexts = new Map();
    const remove = vi.fn();
    const store = { delete: remove, getKey: () => ({}), index: () => ({ openCursor: () => ({}) }), add: vi.fn() };
    const inRange = (low, high) => [...contexts.values()].filter(item => Array.isArray(item.key[0])
        && low[0][0] === item.key[0][0] && item.key[1] <= high[1]);
    const context = {
        getAll: range => ({ result: inRange(...range) }),
        getKey: range => ({ result: inRange(...range)[0]?.key }),
        delete: key => contexts.delete(JSON.stringify(key)),
        put: row => contexts.set(JSON.stringify(row.key), row),
    };
    vi.stubGlobal('IDBKeyRange', { bound: (from, to) => [from, to] });
    const tx = vi.spyOn(database, 'runAiTransaction').mockImplementation((stores, _mode, operation) => {
        expect(stores).toEqual(['ai-turns', 'ai-context']);
        return operation(store, context);
    });
    try {
        context.put({ key, value: { keyword: '지울 검색' } });
        context.put({ key: [[8], id], createdAt: 2 });
        await deleteAiHistory(key, 11);
        expect(remove).toHaveBeenCalledWith([[key, ''], [key, '\uffff']]);
        expect([...contexts.values()]).toEqual([{ key: [[8], id], createdAt: 2 }, { key: marker, createdAt: 11 }]);
        expect(await readAiThreads(7)).toEqual([{ threadId: id, createdAt: 11 }]);
        expect(await hasAiHistory(7)).toBe(true);
        await writeAiTurn(key, { id: 'turn', createdAt: 12, question: '새 질문' }, true);
        expect(store.add).toHaveBeenCalledOnce();
        expect(contexts.has(JSON.stringify(marker))).toBe(false);
        await deleteAiHistory(key, 12);
        await deleteAiHistory(key);
        expect(await hasAiHistory(7)).toBe(false);
        expect(await readAiThreads(7)).toEqual([]);
        expect(await readAiThreads(8)).toEqual([{ threadId: id, createdAt: 2 }]);
    } finally {
        tx.mockRestore();
        vi.unstubAllGlobals();
    }
});

it('keeps the selected conversation key when a stored context is reused', async () => {
    const put = vi.fn();
    const turns = { getKey: () => ({ set onsuccess(done) { done(); }, result: 'q' }) };
    const contexts = { get: () => ({ set onsuccess(done) { done(); }, result: undefined }), put };
    const transaction = vi.spyOn(database, 'runAiTransaction').mockImplementationOnce(
        (_, mode, operation) => {
            expect(mode).toBe('readwrite');
            return operation(turns, contexts);
        },
    );
    try {
        const thread = threadKey(7, 'current');
        const stale = { key: threadKey(8, 'other'), value: { guests: 2 }, revision: 'selected' };
        expect(await writeAiSearchContext(thread, 'q', stale, null)).toBe(true);
        expect(put).toHaveBeenCalledExactlyOnceWith({ ...stale, key: thread });
    } finally {
        transaction.mockRestore();
    }
});

it('로컬 일반 문답은 새로 읽어도 개인 조회와 구분하고 원문을 남기지 않아요', () => {
    const stored = persistableAiTurn({ id: 'local', createdAt: 1, question: '얼음은 왜 떠?', localOnly: true,
        requestScope: { previous: { question: '앞 질문', answer: '앞 답변' } },
        answer: { privateData: true, localExplanation: true, message: '물보다 밀도가 낮아요.' } });
    expect(stored).toEqual({ id: 'local', createdAt: 1, question: '로컬 대화', standalone: true,
        answer: { privateData: true, localExplanation: true, message: '로컬 답변은 저장하지 않아요.' } });
    expect(persistableAiTurn(stored)).toEqual(stored);
});

it('keeps only a neutral history placeholder for personal lookups', () => {
    const turn = { id: 'private-fixture', createdAt: 1, question: '내 대기 순서는?', answer: {
        message: '가게 · 대기 3번째', privateData: true,
        reservations: [{ storeName: '가게', time: '11:00' }],
    } };
    expect(persistableAiTurn(turn)).toEqual({ id: turn.id, createdAt: turn.createdAt, question: '내 정보 조회',
        answer: { privateData: true, message: '내 정보는 다시 조회할 수 있어요.' }, standalone: true });
});

it('drops device actions and unread counts even if a private flag is missing', () => {
    for (const kind of ['change', 'read', 'unread']) {
        const stored = persistableAiTurn({ id: 'controls', createdAt: 1, question: '내 설정 보여줘',
            answer: { message: '사용자별 정보', controls: { kind } } });
        expect(stored.question).toBe('내 정보 조회');
        expect(stored.answer).toEqual({ privateData: true, message: '내 정보는 다시 조회할 수 있어요.' });
    }
});

it('keeps the public reply without persisting the temporary reservation link or a stale badge', () => {
    const turn = { id: 'public-fixture', createdAt: 1, question: '11시로 예약해줘', answer: {
        message: '예약 조건을 확인할 수 있어요.', bookingDraft: { time: '11:00' },
        stores: [{ name: '가게', verifiedBusiness: true }],
    } };
    expect(persistableAiTurn(turn).answer).toEqual({ message: turn.answer.message, stores: [{ name: '가게' }] });
});
