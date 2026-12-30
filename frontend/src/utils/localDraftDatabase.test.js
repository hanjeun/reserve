import { afterEach, expect, it, vi } from 'vitest';
import { createTransactions } from './localDraftDatabase';

afterEach(() => vi.unstubAllGlobals());

function fixture() {
    const transaction = { objectStore: vi.fn(name => ({ name })), abort: vi.fn(), error: null };
    vi.stubGlobal('indexedDB', {
        open() {
            const request = { result: { transaction: () => transaction } };
            queueMicrotask(() => request.onsuccess());
            return request;
        },
    });
    return { transaction, run: createTransactions('fixture', 1, () => {}) };
}

it.each([false, true])('preserves the operation error and never completes a failed write (already closed: %s)', async closed => {
    const { run, transaction } = fixture();
    const failure = new DOMException('쓰기 실패', 'DataError');
    if (closed) transaction.abort.mockImplementation(() => { throw new DOMException('이미 종료됨', 'InvalidStateError'); });
    const write = run(['ai-turns', 'ai-context'], 'readwrite', () => { throw failure; });
    await expect(write).rejects.toBe(failure);
    expect(transaction.abort).toHaveBeenCalledTimes(1);
    expect(transaction.onabort).toBeUndefined();
    expect(transaction.oncomplete).toBeUndefined();
});

it('aborts when acquiring a store fails before the operation starts', async () => {
    const { run, transaction } = fixture();
    const failure = new DOMException('저장소 없음', 'NotFoundError');
    transaction.objectStore.mockImplementation(() => { throw failure; });
    const operation = vi.fn();
    await expect(run('ai-turns', 'readwrite', operation)).rejects.toBe(failure);
    expect(operation).not.toHaveBeenCalled();
    expect(transaction.abort).toHaveBeenCalledTimes(1);
});

it('uses the final transaction error when an asynchronous request fails and the browser aborts', async () => {
    const { run, transaction } = fixture();
    const failure = new DOMException('저장 공간 부족', 'QuotaExceededError');
    const write = run('ai-turns', 'readwrite', () => {
        queueMicrotask(() => {
            transaction.onerror?.();
            transaction.error = failure;
            transaction.onabort();
        });
    });
    await expect(write).rejects.toBe(failure);
    expect(transaction.abort).not.toHaveBeenCalled();
});
