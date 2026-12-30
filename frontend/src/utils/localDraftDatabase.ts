export const AI_TURN_TIME_INDEX = 'by-member-time-id';
export const LOCAL_DRAFT_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export function createTransactions(databaseName: string, version: number, upgrade: (request: IDBOpenDBRequest) => void) {
    let databasePromise: Promise<IDBDatabase> | undefined;
    function openDatabase() {
        if (typeof indexedDB === 'undefined') return Promise.reject(new Error('이 브라우저에서는 로컬 임시저장을 지원하지 않아요.'));
        if (databasePromise) return databasePromise;

        databasePromise = new Promise<IDBDatabase>((resolve, reject) => {
            const request = indexedDB.open(databaseName, version);
            let blocked = false;
            request.onupgradeneeded = () => upgrade(request);
            request.onsuccess = () => {
                const database = request.result;
                if (blocked) { database.close(); return; }
                database.onversionchange = () => {
                    database.close();
                    databasePromise = undefined;
                };
                resolve(database);
            };
            request.onerror = () => {
                if (!blocked) databasePromise = undefined;
                reject(request.error ?? new Error('로컬 임시저장소를 열지 못했어요.'));
            };
            request.onblocked = () => {
                blocked = true;
                databasePromise = undefined;
                reject(new Error('다른 탭에서 임시저장소를 사용 중이에요. 열려 있는 RESERVE 탭을 확인해주세요.'));
            };
        });
        return databasePromise;
    }

    return async <Result>(name: string | string[], mode: IDBTransactionMode, operation: (...stores: IDBObjectStore[]) => Result) => {
        const database = await openDatabase();
        return new Promise<Result>((resolve, reject) => {
            const transaction = database.transaction(name, mode);
            const names = Array.isArray(name) ? name : [name];
            try {
                const result = operation(...names.map(store => transaction.objectStore(store)));
                // 요청 오류가 전파되는 동안에는 transaction.error가 아직 없을 수 있어 종료 시 한 번만 처리해요.
                transaction.oncomplete = () => resolve(result);
                transaction.onabort = () => reject(transaction.error ?? new Error('로컬 임시저장이 중단됐어요.'));
            } catch (error) {
                // 앞서 등록한 쓰기까지 취소하되 이미 종료된 트랜잭션의 오류로 원인을 덮지 않아요.
                try { transaction.abort(); } catch { /* 이미 종료됨 */ }
                reject(error);
            }
        });
    };
}

function createAiStores(request: IDBOpenDBRequest) {
    const database = request.result;
    if (!database.objectStoreNames.contains('ai-context')) database.createObjectStore('ai-context', { keyPath: 'key' });
    const existing = database.objectStoreNames.contains('ai-turns');
    const ai = existing ? request.transaction!.objectStore('ai-turns') : database.createObjectStore('ai-turns', { keyPath: 'key' });
    if (ai.indexNames.contains(AI_TURN_TIME_INDEX)) return;
    ai.createIndex(AI_TURN_TIME_INDEX, ['memberId', 'turn.createdAt', 'turn.id']);
    if (existing) {
        // v3의 회원 번호는 기본 키에만 있어서 업그레이드 트랜잭션에서 인덱스에도 넣는다.
        const migration = ai.openCursor();
        migration.onsuccess = () => {
            const cursor = migration.result;
            if (!cursor) return;
            if (Array.isArray(cursor.primaryKey)) cursor.update({ ...cursor.value, memberId: cursor.primaryKey[0] });
            cursor.continue();
        };
    }
}

export const runDraftTransaction = createTransactions('reserve-local-drafts', import.meta.env.DEV ? 4 : 2, request => {
    const database = request.result;
    for (const name of ['store-forms', 'mail-forms']) {
        if (!database.objectStoreNames.contains(name)) database.createObjectStore(name, { keyPath: 'key' });
    }
    if (import.meta.env.DEV) createAiStores(request);
});

// 로컬 기록을 이어 쓰고 운영에서는 기존 임시저장소의 버전을 유지한다.
export const runAiTransaction = import.meta.env.DEV
    ? runDraftTransaction
    : createTransactions('reserve-ai-conversations', 1, createAiStores);

export async function deleteDraftRecord(name: string, key: IDBValidKey, expectedSavedAt?: number) {
    let matches = true;
    await runDraftTransaction(name, 'readwrite', store => {
        if (expectedSavedAt === undefined) {
            store.delete(key);
            return;
        }
        const request = store.get(key);
        request.onsuccess = () => {
            if (!request.result) return;
            matches = request.result.savedAt === expectedSavedAt;
            if (matches) store.delete(key);
        };
    });
    return matches;
}
