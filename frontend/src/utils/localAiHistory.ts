import { AI_TURN_TIME_INDEX, runAiTransaction } from './localDraftDatabase';
import { readAiCollections } from '../api/localAiResponse';

type MemberId = string | number;
type ThreadKey = MemberId | [MemberId, string];
type Position = { id: string; createdAt: number };
type AiTurn = Position & {
    question?: string;
    answer?: Record<string, unknown>;
    [name: string]: unknown;
};
type SearchContext = { value: unknown; revision: string; expiresAt?: number };
type StoredContext = SearchContext & { key: ThreadKey };
type ThreadSummary = { threadId: string; createdAt: number; question?: string };

const run = <T>(mode: IDBTransactionMode, operation: (store: IDBObjectStore) => T) =>
    runAiTransaction('ai-turns', mode, operation);
const withContext = <T>(mode: IDBTransactionMode, operation: (store: IDBObjectStore, contexts: IDBObjectStore) => T) =>
    runAiTransaction(['ai-turns', 'ai-context'], mode, operation);
const memberRange = (memberId: ThreadKey) => IDBKeyRange.bound([memberId, ''], [memberId, '\uffff']);
const PAGE_SIZE = 20;

// 예전 대화의 키는 그대로 읽고 새 대화만 회원·대화 쌍으로 분리해요.
export const threadKey = (memberId: MemberId, threadId: string): ThreadKey => threadId === 'legacy' ? memberId : [memberId, threadId];
const threadRange = (memberId: MemberId) => IDBKeyRange.bound([[memberId]], [[memberId, []]]);

export async function readAiThreads(memberId: MemberId) {
    const threads: ThreadSummary[] = [];
    await run('readonly', store => {
        const index = store.index(AI_TURN_TIME_INDEX);
        const read = (range: IDBKeyRange, legacy: boolean) => {
            const request = index.openCursor(range, 'prev');
            request.onsuccess = () => {
                const cursor = request.result;
                if (!cursor) return;
                const [key] = cursor.key as [ThreadKey, number, string];
                const { createdAt, question } = persistableAiTurn(cursor.value.turn);
                threads.push({ threadId: !legacy && Array.isArray(key) ? key[1] : 'legacy', createdAt, question });
                // 대화별 최신 문답만 읽고 나머지 본문을 건너뛰어요.
                if (!legacy) cursor.continue([key]);
            };
        };
        read(IDBKeyRange.bound([memberId], [memberId, Infinity]), true);
        read(threadRange(memberId), false);
    });
    return threads.sort((a, b) => b.createdAt - a.createdAt);
}

export async function hasAiHistory(memberId: MemberId) {
    const requests = await run('readonly', store => [store.getKey(memberRange(memberId)), store.getKey(threadRange(memberId))]);
    return requests.some(request => request.result !== undefined);
}

export async function readAiHistory(memberId: ThreadKey, before?: Position, activeId?: string) {
    const turns: AiTurn[] = [];
    let hasOlder = false;
    const read = (store: IDBObjectStore) => {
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
    let context: IDBRequest<StoredContext | undefined> | undefined;
    let activeKey: IDBRequest<IDBValidKey | undefined> | undefined;
    if (before) await run('readonly', read);
    else await withContext('readonly', (store, contexts) => {
        read(store);
        context = contexts.get(memberId);
        if (activeId) activeKey = store.getKey([memberId, activeId]);
    });
    return { turns: turns.reverse(), hasOlder, context: context?.result,
        ...(activeKey ? { activeExists: activeKey.result !== undefined } : {}) };
}

export function persistableAiTurn(turn: AiTurn): AiTurn {
    if (turn.answer?.localExplanation === true) {
        return { id: turn.id, createdAt: turn.createdAt, question: '로컬 대화',
            answer: { privateData: true, localExplanation: true, message: '로컬 답변은 저장하지 않아요.' }, standalone: true };
    }
    if (turn.answer?.privateData || turn.answer?.controls || Array.isArray(turn.answer?.reservations) && turn.answer.reservations.length) {
        return { id: turn.id, createdAt: turn.createdAt, question: '내 정보 조회',
            answer: { privateData: true, message: '내 정보는 다시 조회할 수 있어요.' }, standalone: true };
    }
    if (!turn.answer) return turn;
    const { stores, posts, reservations, sources, ...fields } = turn.answer;
    const answer: Record<string, unknown> & ReturnType<typeof readAiCollections> = {
        ...fields, ...readAiCollections({ stores, posts, reservations, sources }),
    };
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

export async function writeAiTurn(memberId: ThreadKey, turn: AiTurn, create: boolean) {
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

export function deleteAiHistory(memberId: ThreadKey) {
    return withContext('readwrite', (store, contexts) => {
        store.delete(memberRange(memberId));
        contexts.delete(memberId);
    });
}

export async function writeAiSearchContext(memberId: ThreadKey, turnId: string, entry: SearchContext, expectedRevision?: string | null) {
    let saved = false;
    await withContext('readwrite', (turns, contexts) => {
        const exists = turns.getKey([memberId, turnId]);
        exists.onsuccess = () => {
            if (exists.result === undefined) return;
            const current: IDBRequest<StoredContext | undefined> = contexts.get(memberId);
            current.onsuccess = () => {
                // 다른 탭에서 더 최근에 선택한 가게나 지운 기록을 늦은 도구 응답으로 덮지 않는다.
                if (expectedRevision !== undefined && (current.result?.revision ?? null) !== expectedRevision) return;
                contexts.put({ ...entry, key: memberId });
                saved = true;
            };
        };
    });
    return saved;
}
