import { AI_TURN_TIME_INDEX, runAiTransaction } from './localDraftDatabase';
import { readAiCollections } from '../api/localAiResponse';

const run = (mode, operation) => runAiTransaction('ai-turns', mode, operation);
const withContext = (mode, operation) => runAiTransaction(['ai-turns', 'ai-context'], mode, operation);
const memberRange = memberId => IDBKeyRange.bound([memberId, ''], [memberId, '\uffff']);
const PAGE_SIZE = 20;

export async function hasAiHistory(memberId) {
    const request = await run('readonly', store => store.getKey(memberRange(memberId)));
    return request.result !== undefined;
}

export async function readAiHistory(memberId, before, activeId) {
    const turns = [];
    let hasOlder = false;
    const read = store => {
        const upper = before ? [memberId, before.createdAt, before.id] : [memberId, Infinity];
        const rows = store.index(AI_TURN_TIME_INDEX).openCursor(IDBKeyRange.bound([memberId], upper, false, Boolean(before)), 'prev');
        rows.onsuccess = () => {
            const cursor = rows.result;
            if (!cursor) return;
            if (turns.length === PAGE_SIZE) { hasOlder = true; return; }
            turns.push(persistableAiTurn(cursor.value.turn));
            cursor.continue();
        };
    };
    let context, activeKey;
    if (before) await run('readonly', read);
    else await withContext('readonly', (store, contexts) => {
        read(store);
        context = contexts.get(memberId);
        if (activeId) activeKey = store.getKey([memberId, activeId]);
    });
    return { turns: turns.reverse(), hasOlder, context: context?.result,
        ...(activeKey ? { activeExists: activeKey.result !== undefined } : {}) };
}

export function persistableAiTurn(turn) {
    if (turn.answer?.privateData || turn.answer?.controls || Array.isArray(turn.answer?.reservations) && turn.answer.reservations.length) {
        return { id: turn.id, createdAt: turn.createdAt, question: '내 정보 조회',
            answer: { privateData: true, message: '내 정보는 다시 조회할 수 있어요.' }, standalone: true };
    }
    if (!turn.answer) return turn;
    const { stores, posts, reservations, sources, ...fields } = turn.answer;
    const answer = { ...fields, ...readAiCollections({ stores, posts, reservations, sources }) };
    // 새로고침 뒤에는 확인 동작과 당시의 공개 배지 노출 여부를 복원하지 않는다.
    delete answer.bookingDraft;
    delete answer.reservationAction;
    delete answer.reservationOutcome;
    if (answer.stores?.some(store => Object.hasOwn(store, 'verifiedBusiness'))) {
        answer.stores = answer.stores.map(store => {
            const saved = { ...store };
            delete saved.verifiedBusiness;
            return saved;
        });
    }
    return { ...turn, answer };
}

export async function writeAiTurn(memberId, turn, create) {
    const key = [memberId, turn.id];
    const stored = persistableAiTurn(turn);
    let saved = false;
    await run('readwrite', store => {
        if (create) {
            store.add({ key, memberId, turn: stored });
            saved = true;
            return;
        }
        // 다른 탭에서 지운 질문은 늦게 도착한 답변으로 다시 만들지 않는다.
        const request = store.getKey(key);
        request.onsuccess = () => {
            if (request.result === undefined) return;
            store.put({ key, memberId, turn: stored });
            saved = true;
        };
    });
    return saved;
}

export function deleteAiHistory(memberId) {
    return withContext('readwrite', (store, contexts) => {
        store.delete(memberRange(memberId));
        contexts.delete(memberId);
    });
}

export async function writeAiSearchContext(memberId, turnId, entry, expectedRevision) {
    let saved = false;
    await withContext('readwrite', (turns, contexts) => {
        const exists = turns.getKey([memberId, turnId]);
        exists.onsuccess = () => {
            if (exists.result === undefined) return;
            const current = contexts.get(memberId);
            current.onsuccess = () => {
                // 다른 탭에서 더 최근에 선택한 가게나 지운 기록을 늦은 도구 응답으로 덮지 않는다.
                if (expectedRevision !== undefined && (current.result?.revision ?? null) !== expectedRevision) return;
                contexts.put({ key: memberId, ...entry });
                saved = true;
            };
        };
    });
    return saved;
}
