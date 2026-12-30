import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import KakaoMap from './KakaoMap';
import { markerPoint, resolveKakaoMarker } from './kakaoMapLocation';
import { loadKakaoMapsSdk } from './kakaoMapsLoader';

const motion = vi.hoisted(() => ({ reduced: false }));
vi.mock('../../hooks/useReducedMotion', () => ({ default: () => motion.reduced }));
vi.mock('./kakaoMapsLoader', () => ({ loadKakaoMapsSdk: vi.fn() }));
let maps;
beforeEach(() => {
    vi.stubGlobal('IntersectionObserver', undefined);
    motion.reduced = false;
    class LatLng { constructor(lat, lng) { this.lat = lat; this.lng = lng; } getLat() { return this.lat; } getLng() { return this.lng; } }
    maps = {
        LatLng,
        Map: vi.fn(function (container, options) {
            this.container = container; this.center = options.center; this.level = options.level;
            this.getCenter = () => this.center; this.getLevel = () => this.level;
            this.setCenter = point => { this.center = point; }; this.relayout = vi.fn();
            this.jump = vi.fn((point, level) => { this.center = point; this.level = level; });
        }),
        CustomOverlay: vi.fn(function ({ map, content }) {
            map.container.append(content); this.setMap = value => { if (!value) content.remove(); };
        }),
        services: { Status: { OK: 'OK' }, Geocoder: vi.fn(function () {
            this.addressSearch = vi.fn((address, callback) => callback([{ address_name: address, y: '1', x: '2' }], 'OK'));
        }) },
    };
    loadKakaoMapsSdk.mockReset().mockResolvedValue({ maps });
});
afterEach(() => vi.unstubAllGlobals());

it.each([false, true])('restores position and zoom on the same map with reduced motion=%s', async reduced => {
    motion.reduced = reduced;
    render(<KakaoMap latitude={37.5} longitude={127} address="서울" storeName="가게" />);
    const button = await screen.findByRole('button', { name: '가게 위치로 돌아가기' });
    const map = maps.Map.mock.instances[0];
    map.center = new maps.LatLng(36, 126); map.level = 10;
    fireEvent.click(button);
    expect(map.jump).toHaveBeenCalledWith(expect.objectContaining({ lat: 37.5, lng: 127 }), 4, { animate: !reduced });
    fireEvent.click(button);
    expect(map.jump).toHaveBeenCalledTimes(1);
    expect(maps.Map).toHaveBeenCalledTimes(1);
    expect(loadKakaoMapsSdk).toHaveBeenCalledTimes(1);
    expect(maps.services.Geocoder).not.toHaveBeenCalled();
    expect(screen.getByRole('link', { name: '카카오맵으로 보기' })).toHaveAttribute('href', 'https://map.kakao.com/link/search/' + encodeURIComponent('서울'));
});

it('selects the exact road and postal code and places the overlay at the unrounded road point', async () => {
    const road = { address_name: '경기  합성시 예시로 2', zone_no: '00002', x: '127.2', y: '37.1' };
    maps.services.Geocoder.mockImplementationOnce(function () {
        this.addressSearch = vi.fn((address, callback) => callback([
            { road_address: { ...road, zone_no: '00001', x: '127' } },
            { road_address: { ...road, address_name: '경기 합성시 예시로 20' } },
            { road_address: road, x: '127', y: '37' },
        ], 'OK'));
    });
    render(<KakaoMap address="경기도 합성시 예시로 2" zipCode="00002" latitude="37text" longitude="127" storeName="가게" />);
    await screen.findByRole('button', { name: '가게 위치로 돌아가기' });
    const point = maps.Map.mock.instances[0].center;
    expect(point).toMatchObject({ lat: Number(road.y), lng: Number(road.x) });
    expect(maps.CustomOverlay.mock.calls[0][0].position).toBe(point);
    expect(maps.CustomOverlay.mock.calls[0][0]).toMatchObject({ xAnchor: 0.5, yAnchor: 1 });
});

it('uses the matching parcel point and rejects unnamed or contradictory building results', () => {
    const road = { address_name: '합성로 1', zone_no: '00001', building_name: '예시관', x: '2', y: '1' };
    const parcel = { address_name: '합성동 1', x: '4', y: '3' };
    const row = { x: '6', y: '5', address: parcel, road_address: road, address_name: road.address_name };
    expect(resolveKakaoMarker([row], parcel.address_name, road.zone_no)).toEqual({ lat: 3, lng: 4 });
    expect(resolveKakaoMarker([row], road.address_name, road.zone_no)).toEqual({ lat: 1, lng: 2 });
    expect(resolveKakaoMarker([{ x: '2', y: '1' }], road.address_name)).toBeNull();
    expect(resolveKakaoMarker([{ ...row, address_name: '합성로 2' }], '합성로 2', road.zone_no)).toBeNull();
    const sameName = { ...row, road_address: { ...road, x: '8' } };
    expect(resolveKakaoMarker([row, sameName], road.address_name, road.zone_no)).toBeNull();
});

it('does not guess from an adjacent building, conflicting markers or malformed coordinates', () => {
    const a = { address_name: '가상로 1', x: '127', y: '37' };
    expect(resolveKakaoMarker([a], '가상로 10')).toBeNull();
    expect(resolveKakaoMarker([a, { ...a, x: '128' }], '가상로 1')).toBeNull();
    expect(resolveKakaoMarker([a, a], '가상로 1')).toEqual({ lat: 37, lng: 127 });
    expect(resolveKakaoMarker([{ ...a, road_address: { zone_no: '10000' } }], '가상로 1', '20000')).toBeNull();
    expect(resolveKakaoMarker([{ address: { address_name: '가상동 1' }, x: '127', y: '37' }], '가상동 1')).toEqual({ lat: 37, lng: 127 });
    expect(markerPoint(37 + 1 / 1234567, 127 + 1 / 7654321)).toEqual({ lat: 37 + 1 / 1234567, lng: 127 + 1 / 7654321 });
    for (const value of ['37text', '0', -91, Infinity, NaN, null, true, '']) expect(markerPoint(value, 127)).toBeNull();
    expect(markerPoint(37, 181)).toBeNull();
});

it('geocodes missing coordinates once and never repeats it during restoration', async () => {
    render(<KakaoMap address="서울" storeName="주소 가게" />);
    const button = await screen.findByRole('button', { name: '주소 가게 위치로 돌아가기' });
    const map = maps.Map.mock.instances[0];
    map.center = new maps.LatLng(36, 126); map.level = 10;
    await act(async () => fireEvent.click(button));
    expect(maps.services.Geocoder).toHaveBeenCalledTimes(1);
    expect(maps.services.Geocoder.mock.instances[0].addressSearch).toHaveBeenCalledTimes(1);
    expect(maps.Map).toHaveBeenCalledTimes(1);
});

it('keeps the position chosen while the first map layout is settling', async () => {
    vi.useFakeTimers();
    try {
        await act(async () => { render(<KakaoMap latitude={1} longitude={2} storeName="합성 가게" />); });
        const map = maps.Map.mock.instances[0];
        const panned = new maps.LatLng(3, 4);
        map.center = panned;
        map.level = 8;
        act(() => vi.advanceTimersByTime(100));
        expect(map.relayout).toHaveBeenCalledOnce();
        expect(map.getCenter()).toBe(panned);
        expect(map.getLevel()).toBe(8);
        fireEvent.click(screen.getByRole('button', { name: '합성 가게 위치로 돌아가기' }));
        expect(map.getCenter()).toMatchObject({ lat: 1, lng: 2 });
        expect(map.getLevel()).toBe(4);
    } finally {
        vi.useRealTimers();
    }
});

it('clears old tiles and errors during a new lookup and ignores superseded results', async () => {
    const pending = [];
    maps.services.Geocoder.mockImplementation(function () {
        this.addressSearch = (address, callback) => pending.push({ address, callback });
    });
    const store = { storeName: '합성 가게', address: '합성로 1', zipCode: '00001' };
    const { rerender } = render(<KakaoMap {...store} latitude={1} longitude={2} />);
    await screen.findByRole('button', { name: '합성 가게 위치로 돌아가기' });
    const tiles = document.createElement('div');
    maps.Map.mock.instances[0].container.append(tiles);
    rerender(<KakaoMap {...store} address="합성로 2" />);
    await waitFor(() => expect(pending).toHaveLength(1));
    expect(tiles).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '합성 가게 위치로 돌아가기' })).not.toBeInTheDocument();
    act(() => pending[0].callback([], 'ZERO_RESULT'));
    expect(await screen.findByText('지도를 불러오지 못했어요.')).toBeInTheDocument();

    rerender(<KakaoMap {...store} address="합성로 3" />);
    await waitFor(() => expect(pending).toHaveLength(2));
    expect(screen.queryByText('지도를 불러오지 못했어요.')).not.toBeInTheDocument();
    rerender(<KakaoMap {...store} address="합성로 3" zipCode="00002" />);
    await waitFor(() => expect(pending).toHaveLength(3));
    const respond = (index, zone, x) => pending[index].callback([{
        road_address: { address_name: pending[index].address, zone_no: zone, x, y: '3' },
    }], 'OK');
    act(() => respond(2, '00002', '4'));
    act(() => respond(1, '00001', '8'));
    expect(maps.Map).toHaveBeenCalledTimes(2);
    expect(maps.Map.mock.instances[1].getCenter()).toMatchObject({ lat: 3, lng: 4 });
    expect(screen.getByRole('link', { name: '카카오맵으로 보기' }))
        .toHaveAttribute('href', 'https://map.kakao.com/link/search/' + encodeURIComponent('합성로 3'));
});
