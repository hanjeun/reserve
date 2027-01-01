import { afterEach, expect, it, vi } from 'vitest';
import api from '../api/axios';
import { advanceSession } from '../api/sessionScope';
import { readDistanceSort, rememberDistanceSort } from '../utils/distanceSort';
import { clearLegacyLocationQuery } from '../utils/locationQuery';
import storeService from './storeService';

vi.mock('../api/axios', () => ({ default: { post: vi.fn(), get: vi.fn() } }));

afterEach(() => {
    vi.clearAllMocks();
    history.replaceState(null, '', '/');
});

it('전송 본문에만 반올림한 위치를 담고 일반 목록 URL에는 좌표를 넣지 않는다', async () => {
    const signal = new AbortController().signal;
    const location = { lat: 1.23456, lng: -2.34567 };
    await storeService.getStores({ sort: 'distance', ...location, domain: 'FOOD', page: 1 }, signal);
    expect(api.post).toHaveBeenCalledWith(expect.stringMatching(/\/stores\/distance$/),
        expect.objectContaining({ lat: 1.235, lng: -2.346, domain: 'FOOD', page: 1 }),
        { signal, headers: { 'Cache-Control': 'no-store' } });
    await storeService.getStores({ sort: 'rating', ...location });
    const [url, { params }] = api.get.mock.calls[0];
    expect(url).not.toContain('?');
    expect(params).not.toHaveProperty('lat');
    expect(params).not.toHaveProperty('lng');
    await expect(storeService.getStores({ sort: 'distance', lat: 91, lng: 0 })).rejects.toThrow();
    expect(api.post).toHaveBeenCalledTimes(1);
});

it('기존 링크의 좌표만 제거하고 화면 상태와 해시를 유지한다', () => {
    history.replaceState({ view: 'cards' }, '', '/stores?sort=distance&LAT=1&lng=2&%6cat=3&keyword=tea#list');
    clearLegacyLocationQuery();
    expect(location.search + location.hash).toBe('?sort=rating&keyword=tea#list');
    expect(history.state).toEqual({ view: 'cards' });
});

it('공유 중 다시 인코딩된 위치 키와 전각·숨은 문자가 섞인 키를 정리한다', () => {
    history.replaceState(null, '', '/stores/?sort=distance&%256cat=0&l%E2%80%8Bng=0&ＬＯＮ=0&%25256cat=0&％６cng=0&keyword=latte&ref%25=local#list');
    clearLegacyLocationQuery();
    expect(location.search + location.hash).toBe('?sort=rating&keyword=latte&ref%25=local#list');
});

it('위치를 다시 고르거나 계정이 바뀌면 이전 위치에 접근할 수 없다', () => {
    const position = { sort: 'distance', lat: '1', lng: '2' };
    const first = rememberDistanceSort(position);
    const second = rememberDistanceSort({ ...position, lng: '3' });
    expect(Object.keys(first).sort()).toEqual(['distanceKey', 'sort']);
    expect(readDistanceSort(first.distanceKey)).toBeUndefined();
    expect(readDistanceSort(second.distanceKey).lng).toBe('3');
    advanceSession();
    expect(readDistanceSort(second.distanceKey)).toBeUndefined();
});
