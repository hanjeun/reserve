import { beforeEach, expect, it, vi } from 'vitest';
import api from '../api/axios';
import storeService from './storeService';

vi.mock('../api/axios', () => ({ default: { get: vi.fn(), patch: vi.fn() } }));
beforeEach(() => api.get.mockReset().mockResolvedValue({ content: [] }));

it('keeps existing search parameters and forwards an optional cancellation signal', async () => {
    const params = { keyword: '공방', page: 1, size: 20 };
    await storeService.getStores(params);
    expect(api.get).toHaveBeenLastCalledWith('/api/stores', { params });
    const controller = new AbortController();
    await storeService.getStores(params, controller.signal);
    expect(api.get).toHaveBeenLastCalledWith('/api/stores', { params, signal: controller.signal });
    await storeService.getMyStores(controller.signal);
    expect(api.get).toHaveBeenLastCalledWith('/api/stores/my', { signal: controller.signal });
});

it('가게 통계 비교에 선택한 기간과 요청 취소 신호를 전달해요', async () => {
    const controller = new AbortController();
    await storeService.getMyStoreComparison('month', controller.signal);
    expect(api.get).toHaveBeenCalledWith('/api/stores/my/statistics', {
        params: { range: 'month' }, signal: controller.signal,
    });
});

it('자동 승인 변경 시 확인한 값이 있으면 false도 서버에 전달해요', async () => {
    await storeService.toggleAutoApproval(4, true);
    expect(api.patch).toHaveBeenLastCalledWith('/api/stores/4/auto-approval', null, { params: { enabled: true } });
    await storeService.toggleAutoApproval(4, true, false);
    expect(api.patch).toHaveBeenLastCalledWith('/api/stores/4/auto-approval', null, { params: { enabled: true, expectedEnabled: false } });
});
