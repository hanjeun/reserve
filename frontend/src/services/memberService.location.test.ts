import { expect, it, vi } from 'vitest';
import api from '../api/axios';
import memberService from './memberService';

vi.mock('../api/axios', () => ({ default: { patch: vi.fn() } }));

it('선택한 주소를 전부 보낼 때만 빈 우편번호와 상세주소로 이전 값을 지워요', async () => {
    const point = { latitude: 0, longitude: 0 };
    const address = { ...point, address: '합성 주소', zipCode: '', addressDetail: '' };
    await memberService.updateLocation(7, address);
    expect(api.patch).toHaveBeenLastCalledWith('/api/member/me/location', { ...address, replaceAddress: true },
        { headers: { 'X-Reserve-Member-Id': '7' } });
    for (const partial of [point, { ...point, address: address.address }, { ...address, address: ' ' }]) {
        await memberService.updateLocation(7, partial);
        expect(vi.mocked(api.patch).mock.lastCall?.[1]).not.toHaveProperty('replaceAddress');
    }
});
