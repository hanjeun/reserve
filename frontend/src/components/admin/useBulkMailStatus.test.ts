import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import api from '../../api/axios';
import { finishMail, trackMail, trackedMail } from '../../services/bulkMailProgress';
import useBulkMailStatus from './useBulkMailStatus';

const client = vi.hoisted(() => ({ invalidateQueries: vi.fn() }));
vi.mock('@tanstack/react-query', () => ({ useQueryClient: () => client }));
vi.mock('../../api/axios', () => ({ default: { get: vi.fn() } }));

const owner = '39';
const row = { batchId: 'ef998ede-e889-49ac-8146-aeeab85fa42a', requestId: '02a9df08-8523-47b2-903a-85eb9238ef34', fingerprint: '0'.repeat(64) };
const message = { success: vi.fn(), warning: vi.fn() };
const receipt = { batchId: row.batchId, total: 2, pending: 2, simulated: 0, sent: 0, blocked: 0, review: 0, localOnly: true, issues: [] };
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(() => {
    vi.useFakeTimers();
    vi.resetAllMocks();
});
afterEach(() => {
    finishMail(owner, row.batchId);
    vi.useRealTimers();
});

it('화면을 다시 열면 자기 접수만 조회하고 모의 발송은 보낸 메일로 표시하지 않아요', async () => {
    vi.mocked(api.get).mockResolvedValueOnce(receipt).mockResolvedValueOnce({ ...receipt, pending: 0, simulated: 2 });
    const first = renderHook(() => useBulkMailStatus(owner, message));
    act(() => trackMail(owner, row));
    await advance(2000);
    expect(api.get).toHaveBeenCalledTimes(1);
    first.unmount();
    const another = renderHook(() => useBulkMailStatus('40', message));
    await advance(10000);
    expect(api.get).toHaveBeenCalledTimes(1);
    another.unmount();
    const reopened = renderHook(() => useBulkMailStatus(owner, message));
    await advance(2000);
    expect(message.success).toHaveBeenCalledOnce();
    expect(client.invalidateQueries).not.toHaveBeenCalled();
    expect(trackedMail(owner)).toEqual([]);
    await advance(60000);
    expect(api.get).toHaveBeenCalledTimes(2);
    reopened.unmount();
});

it.each([401, 403])('권한 오류 %i에서는 재조회를 멈추고 접수 키는 유지해요', async status => {
    vi.mocked(api.get).mockRejectedValueOnce({ status });
    trackMail(owner, row);
    const ui = renderHook(() => useBulkMailStatus(owner, message));
    await advance(120000);
    expect(api.get).toHaveBeenCalledOnce();
    expect(message.success).not.toHaveBeenCalled();
    expect(trackedMail(owner)).toEqual([row]);
    ui.unmount();
});
