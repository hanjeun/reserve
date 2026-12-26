type Tracked = { batchId: string; fingerprint: string; requestId: string };
const sessions = new Map<string, readonly Tracked[]>();
const listeners = new Set<() => void>();
const empty: readonly Tracked[] = [];
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const storageKey = (owner: string) => 'reserve:bulk-receipts:' + owner;

export function trackedMail(owner: string): readonly Tracked[] {
    if (!owner) return empty;
    const cached = sessions.get(owner);
    if (cached) return cached;
    let rows = empty;
    try {
        const data: unknown = JSON.parse(sessionStorage.getItem(storageKey(owner)) ?? '[]');
        if (Array.isArray(data)) rows = data.filter(row => row && uuid.test(row.batchId)
            && uuid.test(row.requestId) && /^[0-9a-f]{64}$/.test(row.fingerprint));
    } catch { /* 개인 정보가 들어 있는 본문은 저장하지 않아요. */ }
    sessions.set(owner, rows);
    return rows;
}

export function subscribeMailProgress(update: () => void) {
    listeners.add(update);
    return () => { listeners.delete(update); };
}

function update(owner: string, rows: readonly Tracked[]) {
    sessions.set(owner, rows);
    try {
        if (rows.length) sessionStorage.setItem(storageKey(owner), JSON.stringify(rows));
        else sessionStorage.removeItem(storageKey(owner));
    } catch { /* 저장소를 쓸 수 없는 탭은 메모리에서 추적해요. */ }
    for (const listener of listeners) listener();
}

// 화면이 닫혀도 접수 번호와 재시도 키가 함께 남아야 해요.
export function trackMail(owner: string, row: Tracked) {
    const list = trackedMail(owner);
    if (!list.some(item => item.batchId === row.batchId)) update(owner, [...list, row]);
}

export function finishMail(owner: string, batchId: string) {
    update(owner, trackedMail(owner).filter(item => item.batchId !== batchId));
}
