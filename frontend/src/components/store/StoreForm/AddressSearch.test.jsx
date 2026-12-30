import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AddressSearch from './AddressSearch';
import { searchStoreAddresses } from '../../../services/addressService';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../../../api/axios', () => ({ default: api }));
vi.mock('../../common/icons', async importOriginal => ({
    ...(await importOriginal()),
    EnvironmentOutlined: () => <span />,
}));

const address = (road) => ({
    road_address: { address_name: road, zone_no: '12345', building_name: '건물' },
    address: { address_name: `${road} 지번` }, x: '127.1', y: '37.2',
});
const deferred = () => {
    let resolve;
    let reject;
    const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
    return { promise, resolve, reject };
};

describe('address search result boundaries', () => {
    beforeEach(() => {
        api.get.mockReset();
        api.post.mockReset();
    });

    afterEach(() => { vi.unstubAllEnvs(); });

    it.each([
        ['timeout', { code: 'ECONNABORTED' }],
        ['rate limit', { response: { status: 429 } }],
        ['unavailable', { status: 503 }],
    ])('keeps the explicitly selected public provider on %s and manual retry', async (_, failure) => {
        vi.stubEnv('DEV', false);
        vi.stubEnv('VITE_JUSO_STORE_SEARCH_ENABLED', 'true');
        api.post.mockRejectedValueOnce(failure).mockResolvedValueOnce([{
            roadAddress: '합성로 1', zipCode: '00001', buildingName: '합성관',
        }]);
        const onMeta = vi.fn();
        render(<AddressSearch storeAddress onMeta={onMeta} />);
        fireEvent.change(screen.getByRole('textbox'), { target: { value: '합성로' } });
        expect(await screen.findByRole('alert')).toBeInTheDocument();
        expect(api.post).toHaveBeenCalledExactlyOnceWith('/api/address/store-search', { query: '합성로' });
        expect(api.get).not.toHaveBeenCalled();
        expect(onMeta).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', { name: '다시 불러오기' }));
        const option = await screen.findByRole('option');
        expect(screen.getByText('출처 · 행정안전부')).toBeInTheDocument();
        fireEvent.mouseDown(option);
        expect(api.post).toHaveBeenCalledTimes(2);
        expect(api.post).toHaveBeenLastCalledWith('/api/address/store-search', { query: '합성로' });
        expect(api.get).not.toHaveBeenCalled();
        expect(onMeta).toHaveBeenCalledExactlyOnceWith({
            zipCode: '00001', addressDetail: '합성관', latitude: null, longitude: null,
        });
    });

    it('keeps member location search on Kakao when public store search is enabled', async () => {
        vi.stubEnv('DEV', false);
        vi.stubEnv('VITE_JUSO_STORE_SEARCH_ENABLED', 'true');
        api.get.mockResolvedValueOnce({ documents: [{ ...address('합성로 2'), x: '2', y: '1' }] });
        const onMeta = vi.fn();
        render(<AddressSearch onMeta={onMeta} />);
        fireEvent.change(screen.getByRole('textbox'), { target: { value: '합성로' } });
        const option = await screen.findByRole('option');
        expect(screen.queryByText('출처 · 행정안전부')).not.toBeInTheDocument();
        fireEvent.mouseDown(option);
        expect(api.get).toHaveBeenCalledExactlyOnceWith('/api/address/search', { params: { query: '합성로' } });
        expect(api.post).not.toHaveBeenCalled();
        expect(onMeta).toHaveBeenCalledExactlyOnceWith({
            zipCode: '12345', addressDetail: '건물', latitude: 1, longitude: 2,
        });
    });

    it('keeps only address text and the postal code from store results', async () => {
        api.post.mockResolvedValueOnce([{
            roadAddress: ' 합성 주소 ', zipCode: '00001', jibunAddress: '합성 지번',
            latitude: 'omit', longitude: 'omit', entX: 'omit', entY: 'omit', raw: { extra: 'omit' },
        }]);
        expect(await searchStoreAddresses('합성 주소')).toEqual([{
            roadAddress: '합성 주소', zipCode: '00001', jibunAddress: '합성 지번',
            buildingName: '', latitude: null, longitude: null,
        }]);
    });

    it.each([
        { roadAddress: '  ' }, { zipCode: 'invalid' }, { zipCode: 1 },
        { buildingName: { extra: 'omit' } }, { jibunAddress: [] },
    ])('rejects malformed store address fields without using member search (%#)', async invalid => {
        api.post.mockResolvedValueOnce([{ roadAddress: '합성 주소', zipCode: '00001', ...invalid }]);
        await expect(searchStoreAddresses('합성 주소')).rejects.toThrow('Invalid store address results');
        expect(api.get).not.toHaveBeenCalled();
    });

    it('shows a cooldown instead of an empty result and does not repeat a rate limited search', async () => {
        api.post.mockRejectedValueOnce({ status: 429 });
        render(<AddressSearch storeAddress onChange={vi.fn()} />);
        fireEvent.change(screen.getByRole('textbox'), { target: { value: '검증로' } });
        expect(await screen.findByRole('alert')).toHaveTextContent('잠시 후 다시 검색해주세요');
        expect(api.post).toHaveBeenCalledTimes(1);
        expect(api.get).not.toHaveBeenCalled();
    });

    it('retries the store search without falling back to member location or inferring coordinates', async () => {
        api.post.mockRejectedValueOnce(new Error('unavailable')).mockResolvedValueOnce([{
            roadAddress: '검증로 1', jibunAddress: '검증동 2', zipCode: '01234', buildingName: '검증관',
            latitude: 37, longitude: 127,
        }]);
        const onChange = vi.fn();
        const onMeta = vi.fn();
        render(<AddressSearch storeAddress onChange={onChange} onMeta={onMeta} />);
        const input = screen.getByRole('textbox');
        fireEvent.change(input, { target: { value: ' 검증로 ' } });
        expect(await screen.findByRole('alert')).toHaveTextContent('주소 검색에 실패했어요');
        fireEvent.click(screen.getByRole('button', { name: '다시 불러오기' }));
        const result = await screen.findByRole('option');
        expect(result).toHaveTextContent('검증로 1');
        expect(screen.getByText('출처 · 행정안전부')).toBeInTheDocument();
        expect(result.closest('[data-sentry-block]')).not.toBeNull();
        expect(result).toHaveTextContent('지번 검증동 2');
        expect(result).toHaveTextContent('01234');
        expect(api.post).toHaveBeenCalledTimes(2);
        expect(api.post).toHaveBeenLastCalledWith('/api/address/store-search', { query: '검증로' });
        expect(api.get).not.toHaveBeenCalled();
        fireEvent.keyDown(input, { key: 'Enter' });
        expect(onChange).toHaveBeenCalledExactlyOnceWith('검증로 1');
        expect(onMeta).toHaveBeenCalledExactlyOnceWith({
            zipCode: '01234', addressDetail: '검증관', latitude: null, longitude: null,
        });
    });

    it('does not invent a result state or request for short input', async () => {
        render(<AddressSearch />);
        fireEvent.change(screen.getByRole('textbox'), { target: { value: '서울' } });
        await act(async () => { await new Promise(resolve => setTimeout(resolve, 450)); });
        expect(api.get).not.toHaveBeenCalled();
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        expect(screen.queryByText(/검색 결과가 없어요/)).not.toBeInTheDocument();
    });

    it('labels a successful empty response without offering an error retry', async () => {
        api.get.mockResolvedValue({ documents: [] });
        render(<AddressSearch />);
        fireEvent.change(screen.getByRole('textbox'), { target: { value: '서울 종로' } });
        expect(await screen.findByRole('status')).toHaveTextContent('검색 결과가 없어요');
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        expect(screen.getByRole('textbox')).toHaveAttribute('aria-describedby', screen.getByRole('status').id);
    });

    it('shows a failure and retries the current query without changing address metadata', async () => {
        api.get.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ documents: [address('서울 종로 도로')] });
        const onMeta = vi.fn();
        const onChange = vi.fn();
        render(<AddressSearch onMeta={onMeta} onChange={onChange} />);
        fireEvent.change(screen.getByRole('textbox'), { target: { value: '서울 종로' } });
        expect(await screen.findByRole('alert')).toHaveTextContent('주소 검색에 실패했어요');
        expect(screen.queryByText(/검색 결과가 없어요/)).not.toBeInTheDocument();
        expect(onMeta).not.toHaveBeenCalled();
        expect(onChange).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', { name: '다시 불러오기' }));
        const result = await screen.findByRole('option');
        expect(api.get).toHaveBeenLastCalledWith('/api/address/search', { params: { query: '서울 종로' } });
        fireEvent.mouseDown(result);
        expect(onChange).toHaveBeenCalledWith('서울 종로 도로');
        expect(onMeta).toHaveBeenCalledWith({ zipCode: '12345', addressDetail: '건물', latitude: 37.2, longitude: 127.1 });
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('links keyboard navigation to the highlighted option and skips Enter while composing', async () => {
        api.get.mockResolvedValue({ documents: [address('서울 첫 주소'), address('서울 둘째 주소')] });
        const onChange = vi.fn();
        render(<AddressSearch onChange={onChange} />);
        const input = screen.getByRole('textbox', { name: '주소' });
        fireEvent.change(input, { target: { value: '서울 종로' } });
        const list = await screen.findByRole('listbox');
        const options = screen.getAllByRole('option');
        expect(input).toHaveAttribute('aria-controls', list.id);
        expect(input).toHaveAttribute('aria-activedescendant', options[0].id);
        fireEvent.compositionStart(input);
        fireEvent.keyDown(input, { key: 'ArrowDown' });
        fireEvent.keyDown(input, { key: 'Enter' });
        fireEvent.compositionEnd(input);
        fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 });
        fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
        expect(onChange).not.toHaveBeenCalled();
        expect(input).toHaveAttribute('aria-activedescendant', options[0].id);
        Object.defineProperty(list, 'clientHeight', { value: 40 });
        Object.defineProperties(options[1], { offsetTop: { value: 40 }, offsetHeight: { value: 40 } });
        fireEvent.keyDown(input, { key: 'ArrowDown' });
        expect(input).toHaveAttribute('aria-activedescendant', options[1].id);
        expect(options[1]).toHaveAttribute('aria-selected', 'true');
        expect(list.scrollTop).toBe(40);
        fireEvent.keyDown(input, { key: 'ArrowUp' });
        expect(list.scrollTop).toBe(0);
        fireEvent.keyDown(input, { key: 'ArrowDown' });
        fireEvent.keyDown(input, { key: 'Enter' });
        expect(onChange).toHaveBeenCalledExactlyOnceWith('서울 둘째 주소');
        expect(list).toHaveAttribute('inert');
        expect(input).not.toHaveAttribute('aria-controls');
        expect(input).not.toHaveAttribute('aria-activedescendant');
        expect(screen.getByRole('textbox', { name: '상세주소' })).toBeInTheDocument();
    });

    it('ignores an old failure immediately after editing, before the next debounce request', async () => {
        const old = deferred();
        api.get.mockReturnValueOnce(old.promise).mockResolvedValueOnce({ documents: [] });
        render(<AddressSearch />);
        const input = screen.getByRole('textbox');
        fireEvent.change(input, { target: { value: '서울 종로' } });
        await waitFor(() => expect(api.get).toHaveBeenCalledTimes(1));
        fireEvent.change(input, { target: { value: '부산 해운대' } });
        await act(async () => old.reject(new Error('old query failed')));
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        expect(await screen.findByRole('status')).toHaveTextContent('검색 결과가 없어요');
        expect(api.get).toHaveBeenLastCalledWith('/api/address/search', { params: { query: '부산 해운대' } });
    });

    it('does not replace the latest query results with a late previous response', async () => {
        const old = deferred();
        api.get.mockReturnValueOnce(old.promise).mockResolvedValueOnce({ documents: [address('부산 새 도로')] });
        render(<AddressSearch />);
        const input = screen.getByRole('textbox');
        fireEvent.change(input, { target: { value: '서울 종로' } });
        await waitFor(() => expect(api.get).toHaveBeenCalledTimes(1));
        fireEvent.change(input, { target: { value: '부산 해운대' } });
        expect(await screen.findByRole('option')).toHaveTextContent('부산 새 도로');
        await act(async () => old.resolve({ documents: [address('서울 옛 도로')] }));
        expect(screen.getByRole('option')).toHaveTextContent('부산 새 도로');
        expect(screen.queryByText('서울 옛 도로')).not.toBeInTheDocument();
    });

    it('makes exit-animation results inert as soon as the query changes', async () => {
        api.get.mockResolvedValue({ documents: [address('서울 옛 도로')] });
        const onMeta = vi.fn();
        render(<AddressSearch onMeta={onMeta} />);
        fireEvent.change(screen.getByRole('textbox'), { target: { value: '서울 종로' } });
        const result = await screen.findByRole('option');
        fireEvent.change(screen.getByRole('textbox'), { target: { value: '부산 새 주소' } });
        fireEvent.mouseDown(result);
        expect(onMeta).not.toHaveBeenCalled();
        expect(screen.getByRole('textbox')).toHaveValue('부산 새 주소');
    });

    it('preserves supplied address metadata on focus and clears it only when editing', () => {
        const onMeta = vi.fn();
        render(<AddressSearch value="서울 기존 도로" zipCode="12345" addressDetail="101호" onMeta={onMeta} />);
        const input = screen.getByDisplayValue('서울 기존 도로');
        fireEvent.focus(input);
        expect(onMeta).not.toHaveBeenCalled();
        expect(screen.getByDisplayValue('101호')).toBeInTheDocument();
        fireEvent.change(input, { target: { value: '부산 새 도로' } });
        expect(onMeta).toHaveBeenCalledTimes(1);
        expect(onMeta).toHaveBeenCalledWith({ zipCode: '', addressDetail: '', latitude: null, longitude: null });
        expect(api.get).not.toHaveBeenCalled();
    });

    it('updates and clears postcode details when a parent restores form values', async () => {
        const { rerender } = render(<AddressSearch value="서울 기존 도로" zipCode="12345" addressDetail="101호" />);
        expect(screen.getByText('12345')).toBeInTheDocument();
        expect(screen.getByDisplayValue('101호')).toBeInTheDocument();

        rerender(<AddressSearch value="경기 복원 도로" zipCode="15455" addressDetail="2층" />);
        expect(await screen.findByText('15455')).toBeInTheDocument();
        expect(screen.getByDisplayValue('2층')).toBeInTheDocument();

        rerender(<AddressSearch value="경기 복원 도로" zipCode="" addressDetail="" />);
        await waitFor(() => expect(screen.queryByText('15455')).not.toBeInTheDocument());
        expect(screen.getByPlaceholderText('상세주소 (동, 호수 등)')).toHaveValue('');
    });
});
