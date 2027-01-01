import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import api from '../../api/axios';
import useAuthStore from '../../store/useAuthStore';
import BusinessLicensePhoto from './BusinessLicensePhoto';

const fixture = vi.hoisted(() => ({ preview: vi.fn(), error: vi.fn(), revoke: vi.fn() }));
vi.mock('../../api/axios', () => ({ default: { get: vi.fn() } }));
vi.mock('../../hooks/useMessage', () => ({ default: () => ({ message: { error: fixture.error } }) }));
vi.mock('../../hooks/useImagePreview', () => ({ default: () => ({ handlePreview: fixture.preview, previewNode: null }) }));

const image = () => new Blob(['fixture'], { type: 'image/png' });
const openButton = () => screen.getByRole('button', { name: '사업자등록증 크게 보기' });
beforeEach(() => {
    vi.resetAllMocks();
    let count = 0;
    vi.stubGlobal('URL', class extends URL {
        static createObjectURL() { return 'blob:fixture-' + ++count; }
        static revokeObjectURL(url) { fixture.revoke(url); }
    });
});
afterEach(() => vi.unstubAllGlobals());

it('작은 사진을 먼저 읽고 원본은 클릭할 때 한 번만 읽어 상세가 닫힐 때 해제해요', async () => {
    let resolve;
    api.get.mockResolvedValueOnce(image()).mockReturnValueOnce(new Promise(done => { resolve = done; }));
    const page = render(<BusinessLicensePhoto id={17} />);
    const small = await screen.findByAltText('사업자등록증');
    expect(small).toHaveClass('reserve-list-photo');
    expect(small).toHaveAttribute('src', 'blob:fixture-1');
    expect(api.get).toHaveBeenCalledExactlyOnceWith('/api/business-verification/admin/17/license',
        expect.objectContaining({ params: { thumbnail: true }, responseType: 'blob' }));
    fireEvent.click(openButton());
    expect(openButton()).toBeDisabled();
    expect(api.get).toHaveBeenLastCalledWith('/api/business-verification/admin/17/license',
        expect.objectContaining({ params: { thumbnail: false }, responseType: 'blob' }));
    await act(async () => resolve(image()));
    expect(fixture.preview).toHaveBeenCalledWith({ url: 'blob:fixture-2' }, undefined);
    fireEvent.click(openButton());
    expect(fixture.preview).toHaveBeenCalledTimes(2);
    expect(api.get).toHaveBeenCalledTimes(2);
    page.unmount();
    expect(fixture.revoke).toHaveBeenCalledWith('blob:fixture-1');
    expect(fixture.revoke).toHaveBeenCalledWith('blob:fixture-2');
});

it.each([[320, 160, 112, 56], [160, 320, 56, 112], [320, 320, 112, 112]])(
    '등록증 %i × %i 미리보기는 대화 사진의 긴 변과 원본 비율을 유지해요',
    async (naturalWidth, naturalHeight, width, height) => {
        api.get.mockResolvedValueOnce(image());
        render(<BusinessLicensePhoto id={17} />);
        const small = await screen.findByAltText('사업자등록증');
        Object.defineProperties(small, { naturalWidth: { value: naturalWidth }, naturalHeight: { value: naturalHeight } });
        fireEvent.load(small);
        expect(openButton()).toHaveStyle({ width: width + 'px', height: height + 'px' });
        expect(api.get).toHaveBeenCalledTimes(1);
    }
);

it('신청이나 로그인 세션이 바뀌면 이전 사진을 열지 않아요', async () => {
    let resolve;
    api.get.mockResolvedValueOnce(image()).mockReturnValueOnce(new Promise(done => { resolve = done; })).mockResolvedValue(image());
    const page = render(<BusinessLicensePhoto id={17} />);
    await screen.findByAltText('사업자등록증');
    fireEvent.click(openButton());
    const signal = api.get.mock.lastCall[1].signal;
    page.rerender(<BusinessLicensePhoto id={18} />);
    expect(signal.aborted).toBe(true);
    await act(async () => resolve(image()));
    expect(fixture.preview).not.toHaveBeenCalled();
    expect(fixture.revoke).toHaveBeenCalledWith('blob:fixture-1');
    await screen.findByAltText('사업자등록증');
    act(() => useAuthStore.setState(state => ({ sessionRevision: state.sessionRevision + 1 })));
    expect(fixture.revoke).toHaveBeenCalledWith('blob:fixture-2');
    expect(fixture.error).not.toHaveBeenCalled();
});

it('축소본 오류에도 원본을 열 수 있고 잘못된 형식의 응답은 표시하지 않아요', async () => {
    api.get.mockRejectedValueOnce(new Error('thumbnail')).mockResolvedValueOnce(new Blob(['error'], { type: 'text/html' }))
        .mockResolvedValueOnce(image());
    render(<BusinessLicensePhoto id={17} />);
    await waitFor(() => expect(openButton()).toHaveAttribute('aria-busy', 'false'));
    fireEvent.click(openButton());
    await waitFor(() => expect(fixture.error).toHaveBeenCalledOnce());
    expect(fixture.preview).not.toHaveBeenCalled();
    fireEvent.click(openButton());
    await waitFor(() => expect(fixture.preview).toHaveBeenCalledOnce());
});
