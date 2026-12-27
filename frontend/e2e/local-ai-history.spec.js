import { expect, test } from '@playwright/test';

test('upgrades v3 AI turns and pages one member by stable time and ID without losing existing drafts', async ({ page }) => {
    await page.route('**/__ai-history__', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
    await page.goto('/__ai-history__');
    const result = await page.evaluate(async () => {
        const name = 'reserve-local-drafts';
        await new Promise((resolve, reject) => {
            const open = indexedDB.open(name, 3);
            open.onerror = () => reject(open.error);
            open.onupgradeneeded = () => {
                const db = open.result;
                for (const type of ['store-forms', 'mail-forms']) {
                    db.createObjectStore(type, { keyPath: 'key' }).add({ key: 'draft', content: type });
                }
                const turns = db.createObjectStore('ai-turns', { keyPath: 'key' });
                for (let i = 0; i < 46; i++) {
                    const id = String(i).padStart(2, '0');
                    turns.add({ key: [7, id], turn: { id, createdAt: Math.floor(i / 4), question: '기록 ' + id } });
                }
                turns.add({ key: [8, 'other'], turn: { id: 'other', createdAt: 3, question: '다른 회원' } });
            };
            open.onsuccess = () => { open.result.close(); resolve(); };
        });
        const { readAiHistory, writeAiTurn, deleteAiHistory, hasAiHistory, writeAiSearchContext } = await import('/src/utils/localAiHistory.ts');
        const { runDraftTransaction } = await import('/src/utils/localDraftDatabase.ts');
        const first = await readAiHistory(7, undefined, '00');
        const foreignActive = (await readAiHistory(7, undefined, 'other')).activeExists;
        await writeAiTurn(7, { id: 'new', createdAt: 19, question: '새 질문' }, true);
        const second = await readAiHistory(7, first.turns[0]);
        const third = await readAiHistory(7, second.turns[0]);
        const saved = await writeAiSearchContext(7, 'new', { value: { guests: 2 }, revision: 'selected' }, null);
        const stale = await writeAiSearchContext(7, 'new', { value: { guests: 4 }, revision: 'stale' }, null);
        const restored = (await readAiHistory(7)).context;
        await deleteAiHistory(7);
        const revived = await writeAiTurn(7, { id: 'new', createdAt: 19, partialText: '늦은 조각' }, false);
        const revivedContext = await writeAiSearchContext(7, 'new', { value: { guests: 4 }, revision: 'late' });
        return {
            pages: [first, second, third].map(part => [part.turns.length, part.hasOlder]), outsidePageActive: first.activeExists, foreignActive,
            ids: [...third.turns, ...second.turns, ...first.turns].map(turn => turn.id),
            saved, stale, restored, revived, revivedContext, empty: await readAiHistory(7),
            other: (await readAiHistory(8)).turns.map(turn => turn.id), hasOther: await hasAiHistory(8), hasDeleted: await hasAiHistory(7),
            drafts: await Promise.all(['store-forms', 'mail-forms'].map(async type =>
                (await runDraftTransaction(type, 'readonly', store => store.get('draft'))).result?.content)),
        };
    });
    expect(result.pages).toEqual([[20, true], [20, true], [6, false]]);
    expect(result.ids).toEqual(Array.from({ length: 46 }, (_, i) => String(i).padStart(2, '0')));
    expect(result).toMatchObject({ saved: true, stale: false, revived: false, revivedContext: false, hasOther: true,
        outsidePageActive: true, foreignActive: false,
        hasDeleted: false, restored: { key: 7, value: { guests: 2 }, revision: 'selected' },
        empty: { turns: [], hasOlder: false }, other: ['other'], drafts: ['store-forms', 'mail-forms'] });
    expect(result.empty.context).toBeUndefined();
});

test('lists old and new AI chats without sharing context, personal previews, or deletion across threads', async ({ page }) => {
    await page.route('**/__ai-history__', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
    await page.goto('/__ai-history__');
    const actual = await page.evaluate(async () => {
        const { readAiHistory, readAiThreads, hasAiHistory, writeAiTurn, deleteAiHistory,
            writeAiSearchContext, threadKey } = await import('/src/utils/localAiHistory.ts');
        const first = threadKey(7, 'first');
        const second = threadKey(7, 'second');
        await writeAiTurn(7, { id: 'old', createdAt: 1, question: '예전 질문' }, true);
        await writeAiTurn(first, { id: 'q', createdAt: 2, question: '가게 찾기' }, true);
        await writeAiTurn(second, { id: 'q', createdAt: 3, question: '내 예약', answer: { privateData: true } }, true);
        await writeAiTurn(first, { id: 'r', createdAt: 4, question: '두 번째 가게' }, true);
        await writeAiTurn(threadKey(8, 'first'), { id: 'q', createdAt: 5, question: '다른 계정' }, true);
        await writeAiSearchContext(first, 'q', { revision: 'a', value: { guests: 3 } }, null);
        const threads = await readAiThreads(7);
        await deleteAiHistory(first);
        const kept = (await readAiHistory(second)).turns;
        const removed = await readAiHistory(first);
        await deleteAiHistory(7);
        return { threads, kept, removed, exists: await hasAiHistory(7), foreign: (await readAiThreads(8)).length };
    });
    expect(actual.threads.map(row => [row.threadId, row.question])).toEqual([
        ['first', '두 번째 가게'], ['second', '내 정보 조회'], ['legacy', '예전 질문'],
    ]);
    expect(actual.kept).toHaveLength(1);
    expect(actual.removed.turns).toEqual([]);
    expect(actual.removed.context).toBeUndefined();
    expect(actual.exists).toBe(true);
    expect(actual.foreign).toBe(1);
});
