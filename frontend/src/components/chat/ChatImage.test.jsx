import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import ChatImage from './ChatImage';
import chatService from '../../services/chatService';
import { advanceSession } from '../../api/sessionScope';
import { downloadChatImage, getChatImageBlob } from '../../utils/chatImageTransfer';

const state = vi.hoisted(() => ({ revision: 1 }));
vi.mock('../../store/useAuthStore', () => ({ default: Object.assign(
    selector => selector({ sessionRevision: state.revision }),
    { getState: () => ({ sessionRevision: state.revision }) },
) }));
vi.mock('../../services/chatService', () => ({ default: { getImage: vi.fn(), checkAttachmentAccess: vi.fn() } }));
vi.mock('../common/ImagePreviewPortal', () => ({ default: ({ open, items }) => open
    ? <div role="dialog"><img src={items[0].src} alt="확대 사진" /></div> : null }));
const NativeURL = URL;
const imageAttachment = (content, type = 'image/png') => ({ blob: new Blob([content], { type }) });
let observers;
let autoIntersect;
let visibility;
const flush = async () => { await act(async () => {}); };
const intersect = (near, observer = observers.at(-1)) => act(() => observer.callback([{ target: observer.node, isIntersecting: near }]));
beforeEach(() => {
    state.revision = advanceSession();
    observers = [];
    autoIntersect = true;
    visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    vi.stubGlobal('IntersectionObserver', class {
        constructor(callback, options) { this.callback = callback; this.options = options; observers.push(this); }
        observe(node) { this.node = node; if (autoIntersect) this.callback([{ target: node, isIntersecting: true }]); }
        disconnect() {}
    });
    const urls = class extends NativeURL {};
    urls.createObjectURL = vi.fn().mockReturnValueOnce('blob:first').mockReturnValueOnce('blob:second');
    urls.revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', urls);
    chatService.getImage.mockReset().mockResolvedValue(imageAttachment('png'));
    chatService.checkAttachmentAccess.mockReset().mockResolvedValue(null);
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); vi.restoreAllMocks(); });

it('keeps a local preview until the confirmed server image finishes decoding', async () => {
    const file = new File(['png'], 'photo.png', { type: 'image/png' });
    const view = render(<ChatImage localFile={file} roomId={3} compact />);
    const local = await screen.findByAltText('전송한 사진 미리보기');
    expect(local).toHaveAttribute('src', 'blob:first');
    expect(chatService.getImage).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: '사진 크게 보기' })).toBeNull();

    view.rerender(<ChatImage url="/api/chat/images/48" thumbnailUrl="/api/chat/images/48/thumbnail" roomId={3} compact />);
    const confirmed = await screen.findByAltText('대화에 첨부한 사진');
    expect(local).toBeInTheDocument();
    expect(chatService.getImage).toHaveBeenCalledWith('/api/chat/images/48/thumbnail', expect.any(AbortSignal));
    fireEvent.load(confirmed);
    expect(local).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '사진 크게 보기' })).toBeEnabled();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:first');
});

it.each([401, 403, 404, 410])('clears the local preview when the confirmed thumbnail fails with %s', async status => {
    const file = new File(['png'], 'photo.png', { type: 'image/png' });
    const view = render(<ChatImage localFile={file} roomId={3} compact />);
    const preview = await screen.findByAltText('전송한 사진 미리보기');
    chatService.getImage.mockRejectedValueOnce(Object.assign(new Error('unavailable'), { status }));
    view.rerender(<ChatImage roomId={3} url="/api/chat/images/48" thumbnailUrl="/api/chat/images/48/thumbnail" compact />);
    await waitFor(() => expect(preview).not.toBeInTheDocument());
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:first');
    expect(chatService.getImage).toHaveBeenCalledTimes(1);
    if (status !== 404) expect(screen.queryByRole('button', { name: '사진 크게 보기' })).toBeNull();
});

it('revokes the old account photo, closes its preview and aborts its request on account change', async () => {
    URL.createObjectURL.mockReset().mockReturnValueOnce('blob:first').mockReturnValueOnce('blob:preview').mockReturnValueOnce('blob:second');
    const { rerender, unmount } = render(<ChatImage url="/api/chat/images/1" />);
    fireEvent.load(await screen.findByAltText('대화에 첨부한 사진'));
    fireEvent.click(await screen.findByRole('button', { name: '사진 크게 보기' }));
    expect(await screen.findByAltText('확대 사진')).toHaveAttribute('src', 'blob:preview');
    expect(screen.getByRole('button')).toHaveAttribute('aria-expanded', 'true');
    const signal = chatService.getImage.mock.calls[0][1];
    state.revision = advanceSession();
    await act(async () => { rerender(<ChatImage url="/api/chat/images/1" />); });
    await waitFor(() => expect(screen.getByAltText('대화에 첨부한 사진')).toHaveAttribute('src', 'blob:second'));
    fireEvent.load(screen.getByAltText('대화에 첨부한 사진'));
    expect(screen.getByRole('button')).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(signal.aborted).toBe(true);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:first');
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:preview');
    unmount();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:second');
});

it('keeps the supplied photo ratio while fetching and decoding without showing a second grey image box', async () => {
    let resolve;
    chatService.getImage.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    const view = render(<ChatImage url="/api/chat/images/44" width={600} height={200} />);
    const frame = view.container.querySelector('.reserve-chat-photo-frame');
    expect(frame).toHaveStyle({ width: '240px', aspectRatio: '600 / 200' });
    expect(screen.getByLabelText('사진을 불러오는 중')).toBeInTheDocument();
    await flush();
    await act(async () => resolve(imageAttachment('png')));
    expect(screen.getByLabelText('사진을 불러오는 중')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '사진 크게 보기' })).toBeNull();
    fireEvent.load(screen.getByAltText('대화에 첨부한 사진'));
    expect(screen.queryByLabelText('사진을 불러오는 중')).toBeNull();
    expect(screen.getByRole('button', { name: '사진 크게 보기' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '사진 크게 보기' })).toHaveClass('reserve-chat-photo', 'reserve-photo-preview-trigger');
    expect(frame).toHaveStyle({ aspectRatio: '600 / 200' });
    expect(screen.getByRole('img')).toHaveClass('reserve-chat-photo-image');
});

it('shows a failure explanation when the image cannot be decoded', async () => {
    render(<ChatImage url="/api/chat/images/45" />);
    fireEvent.error(await screen.findByAltText('대화에 첨부한 사진'));
    expect(screen.getByText('사진을 불러오지 못했어요.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '사진 크게 보기' })).toBeNull();
});

it('shows the cached thumbnail on room reentry without another image request or skeleton', async () => {
    const url = '/api/chat/images/61';
    const thumbnailUrl = url + '/thumbnail';
    const photo = { url, thumbnailUrl, roomId: 3, compact: true };
    const first = render(<ChatImage {...photo} />);
    fireEvent.load(await screen.findByAltText('대화에 첨부한 사진'));
    first.unmount();

    render(<ChatImage {...photo} thumbnailReadStartedAt={Date.now()} />);
    expect(screen.getByAltText('대화에 첨부한 사진')).toHaveAttribute('src', 'blob:second');
    expect(screen.queryByLabelText('사진을 불러오는 중')).toBeNull();
    expect(chatService.getImage).toHaveBeenCalledOnce();
    expect(chatService.checkAttachmentAccess).not.toHaveBeenCalled();
});

it('only fetches the original on click and reuses it after an access check', async () => {
    const original = '/api/chat/images/62';
    const thumbnail = original + '/thumbnail';
    let complete;
    chatService.getImage.mockImplementationOnce(async () => imageAttachment('small', 'image/jpeg'))
        .mockImplementationOnce(() => new Promise(resolve => { complete = resolve; }));
    URL.createObjectURL.mockReturnValue('blob:again');
    render(<ChatImage roomId={3} url={original} thumbnailUrl={thumbnail} width={1000} height={2000} compact />);
    fireEvent.load(await screen.findByAltText('대화에 첨부한 사진'));
    expect(chatService.getImage.mock.calls.map(([url]) => url)).toEqual([thumbnail]);
    const button = screen.getByRole('button', { name: '사진 크게 보기' });
    expect(button.closest('.reserve-chat-photo-frame')).toHaveStyle({ width: '56px', height: '112px' });

    fireEvent.click(button);
    expect(screen.getByLabelText('원본 사진을 불러오는 중')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    await flush();
    await act(async () => complete(imageAttachment('original')));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.queryByLabelText('원본 사진을 불러오는 중')).toBeNull();

    fireEvent.keyDown(button, { key: 'Escape' });
    fireEvent.click(button);
    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument());
    expect(chatService.checkAttachmentAccess).toHaveBeenCalledWith(original, expect.any(AbortSignal));
    expect(chatService.getImage.mock.calls.map(([url]) => url)).toEqual([thumbnail, original]);
});

it.each([405, 403])('reopens through the authorized GET only when the previous server cannot handle HEAD (%s)', async status => {
    const original = '/api/chat/images/63';
    URL.createObjectURL.mockReturnValue('blob:current');
    render(<ChatImage roomId={3} url={original} />);
    fireEvent.load(await screen.findByAltText('대화에 첨부한 사진'));
    const button = screen.getByRole('button', { name: '사진 크게 보기' });
    fireEvent.click(button);
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    fireEvent.keyDown(button, { key: 'Escape' });
    chatService.checkAttachmentAccess.mockRejectedValueOnce(Object.assign(new Error('cannot check'), { status }));
    fireEvent.click(button);
    await waitFor(() => expect(button).toHaveAttribute('aria-busy', 'false'));
    if (status === 405) expect(screen.getByRole('dialog')).toBeInTheDocument();
    else expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(chatService.getImage).toHaveBeenCalledTimes(status === 405 ? 2 : 1);
});

it.each([true, false])('uses a smaller photo for a missing original only while access holds (%s)', async readable => {
    const original = '/api/chat/images/64';
    const thumbnail = original + '/thumbnail';
    chatService.getImage.mockResolvedValueOnce(imageAttachment('small'))
        .mockRejectedValueOnce(Object.assign(new Error('not found'), { status: 404 }));
    if (!readable) chatService.checkAttachmentAccess.mockRejectedValueOnce(Object.assign(new Error('not found'), { status: 404 }));
    URL.createObjectURL.mockReturnValue('blob:small');
    render(<ChatImage roomId={3} url={original} thumbnailUrl={thumbnail} />);
    fireEvent.load(await screen.findByAltText('대화에 첨부한 사진'));
    const button = screen.getByRole('button', { name: '사진 크게 보기' });
    fireEvent.click(button);
    await waitFor(() => expect(button).toHaveAttribute('aria-busy', 'false'));
    expect(chatService.checkAttachmentAccess).toHaveBeenCalledWith(thumbnail, expect.any(AbortSignal));
    expect(Boolean(screen.queryByRole('dialog'))).toBe(readable);
    expect(chatService.getImage.mock.calls.map(([url]) => url)).toEqual([thumbnail, original]);
});

it('reads only near the chat scrollport and keeps the mounted Blob when scrolling away and back', async () => {
    autoIntersect = false;
    const view = render(<div className="reserve-messenger-thread-body"><ChatImage roomId={3} url="/api/chat/images/46" /></div>);
    expect(observers[0].options).toMatchObject({ root: view.container.firstChild, rootMargin: '240px 0px' });
    expect(chatService.getImage).not.toHaveBeenCalled();
    intersect(true);
    fireEvent.load(await screen.findByAltText('대화에 첨부한 사진'));
    intersect(false);
    intersect(true);
    await flush();
    expect(chatService.getImage).toHaveBeenCalledTimes(1);
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();
});

it.each(['account', 'room', 'unmount'])('discards a late photo after its %s scope changes', async change => {
    let finish;
    chatService.getImage.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const view = render(<ChatImage roomId={3} url="/api/chat/images/47" />);
    await flush();
    const signal = chatService.getImage.mock.calls[0][1];
    if (change === 'account') state.revision = advanceSession(); // React 렌더 전에 저장소의 계정 변경이 반영된다.
    else if (change === 'room') {
        autoIntersect = false;
        view.rerender(<ChatImage roomId={4} url="/api/chat/images/47" />);
    } else view.unmount();
    await act(async () => finish(imageAttachment('png')));
    expect(URL.createObjectURL).not.toHaveBeenCalled();
    if (change !== 'account') expect(signal.aborted).toBe(true);
});

it('recovers from a network error and a server error within two automatic retries', async () => {
    vi.useFakeTimers();
    chatService.getImage.mockRejectedValueOnce(new Error('connection failed'))
        .mockRejectedValueOnce(Object.assign(new Error('unavailable'), { status: 503 }));
    render(<ChatImage roomId={3} url="/api/chat/images/48" />);
    await flush();
    expect(chatService.getImage).toHaveBeenCalledTimes(1);
    await act(async () => vi.advanceTimersByTimeAsync(500));
    expect(chatService.getImage).toHaveBeenCalledTimes(2);
    await act(async () => vi.advanceTimersByTimeAsync(1500));
    expect(chatService.getImage).toHaveBeenCalledTimes(3);
    expect(screen.getByAltText('대화에 첨부한 사진')).toHaveAttribute('src', 'blob:first');
});

it.each([429, 503])('honors the server delay after a %s even when the image re-enters the viewport', async status => {
    vi.useFakeTimers();
    chatService.getImage.mockRejectedValueOnce(Object.assign(new Error('busy'), { status, retryAfterSeconds: 12 }));
    const view = render(<ChatImage roomId={3} url="/api/chat/images/49" />);
    await flush();
    await act(async () => vi.advanceTimersByTimeAsync(1000));
    intersect(false);
    intersect(true);
    await act(async () => vi.advanceTimersByTimeAsync(10999));
    expect(chatService.getImage).toHaveBeenCalledTimes(1);
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(chatService.getImage).toHaveBeenCalledTimes(2);
    view.unmount();
});

it('stops repeated 429 responses after two retries even after leaving and re-entering', async () => {
    vi.useFakeTimers();
    chatService.getImage.mockRejectedValue(Object.assign(new Error('busy'), { status: 429 }));
    render(<ChatImage roomId={3} url="/api/chat/images/49" />);
    await flush();
    await act(async () => vi.advanceTimersByTimeAsync(12000));
    expect(chatService.getImage).toHaveBeenCalledTimes(3);
    expect(screen.getByText('사진을 불러오지 못했어요.')).toBeInTheDocument();
    intersect(false);
    intersect(true);
    await act(async () => vi.advanceTimersByTimeAsync(12000));
    expect(chatService.getImage).toHaveBeenCalledTimes(3);
});

it.each([401, 403, 404, 410])('never automatically retries a %s photo response', async status => {
    vi.useFakeTimers();
    chatService.getImage.mockRejectedValue(Object.assign(new Error('unavailable'), { status }));
    render(<ChatImage roomId={3} url="/api/chat/images/50" />);
    await flush();
    await act(async () => vi.advanceTimersByTimeAsync(12000));
    expect(chatService.getImage).toHaveBeenCalledTimes(1);
    expect(screen.getByText('사진을 불러오지 못했어요.')).toBeInTheDocument();
});

it('does not mistake a non-image response for a retryable network failure', async () => {
    vi.useFakeTimers();
    chatService.getImage.mockResolvedValue(imageAttachment('html', 'text/html'));
    render(<ChatImage roomId={3} url="/api/chat/images/51" />);
    await flush();
    await act(async () => vi.advanceTimersByTimeAsync(12000));
    expect(chatService.getImage).toHaveBeenCalledTimes(1);
    expect(URL.createObjectURL).not.toHaveBeenCalled();
});

it('measures only nearby photos without IO and pauses hidden-tab work before resuming visible work', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('IntersectionObserver', undefined);
    let top = 1000;
    const bounds = (y, height) => ({ top: y, bottom: y + height, left: 0, right: 300, width: 300, height });
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function () {
        return this.classList.contains('reserve-chat-photo-frame') ? bounds(top, 100) : bounds(0, 300);
    });
    let finish;
    chatService.getImage.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const view = render(<div className="reserve-messenger-thread-body"><ChatImage roomId={3} url="/api/chat/images/52" /></div>);
    await flush();
    expect(chatService.getImage).not.toHaveBeenCalled();
    top = 100;
    fireEvent.scroll(view.container.firstChild);
    await act(async () => vi.advanceTimersByTimeAsync(20));
    expect(chatService.getImage).toHaveBeenCalledTimes(1);
    const signal = chatService.getImage.mock.calls[0][1];
    visibility.mockReturnValue('hidden');
    fireEvent(document, new Event('visibilitychange'));
    expect(signal.aborted).toBe(true);
    await act(async () => finish(imageAttachment('png')));
    expect(URL.createObjectURL).not.toHaveBeenCalled();
    visibility.mockReturnValue('visible');
    fireEvent(document, new Event('visibilitychange'));
    await flush();
    expect(chatService.getImage).toHaveBeenCalledTimes(2);
    expect(screen.getByAltText('대화에 첨부한 사진')).toHaveAttribute('src', 'blob:first');
});

it.each([
    { label: 'legacy fallback', filename: undefined, type: 'image/png', expected: 'reserve-chat-photo-33.png' },
    { label: 'original Korean name', filename: '가게 사진 2026-10-04.png', type: 'image/png', expected: '가게 사진 2026-10-04.png' },
    { label: 'JPEG alias', filename: '사진.JPEG', type: 'image/jpeg', expected: '사진.JPEG' },
    { label: 'unsafe path and extension', filename: 'C:\\fakepath\\사진\r\n.html', type: 'image/png', expected: '사진.png' },
    { label: 'long Unicode name', filename: '사진🍊'.repeat(100) + '.png', type: 'image/png' },
])('downloads a protected image with $label and releases the temporary URL', async ({ filename, type, expected }) => {
    vi.useFakeTimers();
    chatService.getImage.mockResolvedValue(imageAttachment('image', type));
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () {
        if (expected) expect(this.download).toBe(expected);
        else {
            expect(new TextEncoder().encode(this.download).length).toBeLessThanOrEqual(255);
            expect(this.download).toMatch(/^사진.*\.png$/u);
            expect(this.download).not.toContain('\uFFFD');
        }
        expect(this.href).toBe('blob:first');
        expect(this.isConnected).toBe(true);
    });
    const controller = new AbortController();
    await downloadChatImage('/api/v1/chat/images/33', controller.signal, () => true, filename);
    expect(chatService.getImage).toHaveBeenCalledWith('/api/v1/chat/images/33', controller.signal);
    expect(click).toHaveBeenCalledTimes(1);
    expect(document.querySelector('a[download]')).toBeNull();
    vi.runAllTimers();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:first');
});

it('does not start a download after its account or request becomes stale', async () => {
    let finish;
    chatService.getImage.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    let current = true;
    const controller = new AbortController();
    const pending = downloadChatImage('/api/chat/images/33', controller.signal, () => current);
    current = false;
    finish(imageAttachment('png'));
    await pending;
    expect(URL.createObjectURL).not.toHaveBeenCalled();
    controller.abort();
    await downloadChatImage('/api/chat/images/33', controller.signal, () => true);
    expect(chatService.getImage).toHaveBeenCalledTimes(1);
});

it('rejects arbitrary URLs and non-image responses before creating a download', async () => {
    await expect(getChatImageBlob('https://example.invalid/photo.png', new AbortController().signal)).rejects.toThrow('사진 주소');
    expect(chatService.getImage).not.toHaveBeenCalled();
    chatService.getImage.mockResolvedValue(imageAttachment('html', 'text/html'));
    await expect(downloadChatImage('/api/chat/images/33', new AbortController().signal, () => true)).rejects.toThrow('사진 응답 형식');
    chatService.getImage.mockResolvedValue(imageAttachment('invalid', 'constructor'));
    await expect(getChatImageBlob('/api/chat/images/33', new AbortController().signal))
        .rejects.toMatchObject({ code: 'CHAT_IMAGE_INVALID' });
    expect(URL.createObjectURL).not.toHaveBeenCalled();
});
