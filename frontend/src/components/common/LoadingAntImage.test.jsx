import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Image } from 'antd';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import LoadingAntImage from './LoadingAntImage';

const FIRST = '/api/v1/feed/media/101';
const SECOND = '/api/v1/feed/media/102';
const FALLBACK = '/api/v1/feed/media/103';
let observers;
let preflight;
let visibility;
const flush = async () => { await act(async () => {}); };
const enter = (observer = observers.at(-1)) => act(() => observer.callback([{ target: observer.node, isIntersecting: true }]));

beforeEach(() => {
    observers = [];
    visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    vi.stubGlobal('IntersectionObserver', class {
        constructor(callback, options) { this.callback = callback; this.options = options; observers.push(this); }
        observe(node) { this.node = node; }
        disconnect() {}
    });
    // 실제 rc-image의 detached img.src 설정을 포착한다. jsdom은 HTTP/S3를 읽지 않는다.
    const setter = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src').set;
    preflight = vi.spyOn(HTMLImageElement.prototype, 'src', 'set').mockImplementation(function (value) {
        setter.call(this, value);
    });
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); vi.restoreAllMocks(); });

it('offers the shared enlarge hint and keyboard action while preserving controlled preview options', async () => {
    const onOpenChange = vi.fn();
    const view = render(<LoadingAntImage src={FIRST} alt="가게 사진" preview={{ open: false, onOpenChange }} />);
    const trigger = await screen.findByRole('button', { name: '가게 사진 크게 보기' });
    expect(trigger.querySelector('.ant-image-cover')).toBeEmptyDOMElement();
    expect(screen.queryByText('크게 보기')).toBeNull();
    expect(trigger).toHaveClass('reserve-photo-preview-trigger');
    fireEvent.keyDown(trigger, { key: 'Enter' });
    expect(onOpenChange).toHaveBeenCalledWith(true);
    view.rerender(<LoadingAntImage src={FIRST} alt="가게 사진" preview={false} />);
    expect(screen.queryByRole('button')).toBeNull();
    expect(view.container.querySelector('.ant-image-cover')).toBeNull();
    fireEvent.click(screen.getByAltText('가게 사진'));
    expect(onOpenChange).toHaveBeenCalledTimes(1);
});

it('withholds protected sources from real AntD preflight until visible, preserving the full preview group', async () => {
    const view = render(<Image.PreviewGroup items={[FIRST, SECOND]}>
        <div className="reserve-feed-media-item"><LoadingAntImage src={FIRST} srcSet={`${FIRST} 1x`} fallback={FALLBACK}
            loading="lazy" alt="첫 사진" width="100%" height="100%" referrerPolicy="no-referrer" decoding="async"
            classNames={{ image: 'test-image', root: 'test-root' }} style={{ aspectRatio: 'auto', objectFit: 'cover' }} /></div>
        <div className="reserve-feed-media-item"><LoadingAntImage src={SECOND} loading="lazy" alt="둘째 사진" /></div>
    </Image.PreviewGroup>);
    await flush();
    expect(preflight).not.toHaveBeenCalled();
    expect(view.container.querySelector('img')).toBeNull();
    expect(view.container.querySelector('.reserve-skeleton-block--local')).toBeInTheDocument();
    expect(view.container.querySelector('.reserve-feed-media-item > .ant-image')).toBeInTheDocument();
    expect(observers[0].options).toMatchObject({ root: null, rootMargin: '240px 0px' });
    enter(observers[0]);
    const first = await screen.findByAltText('첫 사진');
    expect(first).toHaveAttribute('src', FIRST);
    expect(first).toHaveAttribute('srcset', `${FIRST} 1x`);
    expect(first).toHaveAttribute('referrerpolicy', 'no-referrer');
    expect(first).toHaveAttribute('loading', 'lazy');
    expect(first).toHaveClass('test-image');
    expect(first).toHaveStyle({ aspectRatio: 'auto', objectFit: 'cover' });
    expect(preflight.mock.calls.some(([src]) => src === FIRST)).toBe(true);
    expect(preflight.mock.calls.some(([src]) => src === SECOND || src === FALLBACK)).toBe(false);
    expect(screen.queryByAltText('둘째 사진')).toBeNull();
    fireEvent.load(first);
    fireEvent.click(first);
    await waitFor(() => expect(document.querySelector('.ant-image-preview-img')).toHaveAttribute('src', FIRST));
    fireEvent.keyDown(window, { key: 'ArrowRight', keyCode: 39 });
    await waitFor(() => expect(document.querySelector('.ant-image-preview-img')).toHaveAttribute('src', SECOND));
});

it('rechecks a replaced source, including A to B to A, without a fallback request from an empty src', async () => {
    const view = render(<LoadingAntImage src={FIRST} loading="lazy" placeholder={false} fallback={FALLBACK} alt="사진" />);
    const firstObserver = observers[0];
    expect(view.container.querySelector('.reserve-skeleton-block--local')).toBeInTheDocument();
    expect(preflight).not.toHaveBeenCalled();
    enter();
    await screen.findByAltText('사진');
    await flush();
    const count = preflight.mock.calls.length;
    view.rerender(<LoadingAntImage src={SECOND} loading="lazy" placeholder={false} fallback={FALLBACK} alt="사진" />);
    const secondObserver = observers.at(-1);
    enter(firstObserver);
    await flush();
    expect(view.container.querySelector('img')).toBeNull();
    expect(preflight).toHaveBeenCalledTimes(count);
    view.rerender(<LoadingAntImage src={FIRST} loading="lazy" placeholder={false} fallback={FALLBACK} alt="사진" />);
    enter(secondObserver);
    await flush();
    expect(view.container.querySelector('img')).toBeNull();
    expect(preflight).toHaveBeenCalledTimes(count);
    enter();
    expect(await screen.findByAltText('사진')).toHaveAttribute('src', FIRST);
    expect(preflight.mock.calls.some(([src]) => src === SECOND || src === FALLBACK)).toBe(false);
});

it('checks actual horizontal clipping without IO and does not admit sources in a hidden tab', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('IntersectionObserver', undefined);
    let left = 600;
    const rect = (x, width) => ({ top: 0, bottom: 200, left: x, right: x + width, width, height: 200 });
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function () {
        return this.className?.includes?.('reserve-lazy-image-') ? rect(left, 100) : rect(0, 300);
    });
    const view = render(<div style={{ overflowX: 'auto' }}><LoadingAntImage src={FIRST} loading="lazy" alt="사진" /></div>);
    await flush();
    expect(preflight).not.toHaveBeenCalled();
    left = 100;
    visibility.mockReturnValue('hidden');
    fireEvent.scroll(view.container.firstChild);
    await act(async () => vi.advanceTimersByTimeAsync(20));
    expect(preflight).not.toHaveBeenCalled();
    visibility.mockReturnValue('visible');
    fireEvent(document, new Event('visibilitychange'));
    await flush();
    expect(screen.getByAltText('사진')).toHaveAttribute('src', FIRST);
    expect(preflight.mock.calls.some(([src]) => src === FIRST)).toBe(true);
});

it.each([undefined, 'eager'])('keeps original eager source, geometry and preview behavior for loading=%s', async loading => {
    const view = render(<LoadingAntImage src={FIRST} loading={loading} alt="사진" imageSize={{ width: 600, height: 800 }}
        style={{ height: '360px', objectFit: 'contain' }} rootClassName="original-root" referrerPolicy="no-referrer" />);
    await flush();
    expect(observers).toHaveLength(0);
    expect(screen.getByAltText('사진')).toHaveAttribute('src', FIRST);
    expect(screen.getByAltText('사진')).toHaveStyle({ aspectRatio: 'auto 600 / 800', height: '360px', objectFit: 'contain' });
    expect(screen.getByRole('button', { name: '사진 크게 보기' })).toHaveClass('original-root');
    expect(view.container.querySelector('[class*="reserve-lazy-image-"]')).toBeNull();
    expect(preflight.mock.calls.some(([src]) => src === FIRST)).toBe(true);
});

it('ignores a detached observer after unmount', async () => {
    const view = render(<LoadingAntImage src={FIRST} loading="lazy" alt="사진" />);
    const observer = observers[0];
    view.unmount();
    enter(observer);
    await flush();
    expect(preflight).not.toHaveBeenCalled();
});

it('retries only an offline failure on visible reconnect with the same URL and preserves onError', async () => {
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const onError = vi.fn();
    render(<><LoadingAntImage src={FIRST} alt="가게" onError={onError} /><LoadingAntImage src={SECOND} alt="다른 사진" /></>);
    const img = screen.getByAltText('가게');
    fireEvent.error(img);
    fireEvent.error(img);
    expect(onError).toHaveBeenCalledTimes(2);
    const count = preflight.mock.calls.length;
    visibility.mockReturnValue('hidden');
    online.mockReturnValue(true);
    fireEvent(window, new Event('online'));
    expect(img).toHaveAttribute('src', FIRST);
    visibility.mockReturnValue('visible');
    fireEvent(document, new Event('visibilitychange'));
    const detachedChecks = () => preflight.mock.calls.slice(count).filter((_, i) => !preflight.mock.contexts[count + i].isConnected);
    await waitFor(() => expect(detachedChecks()).toEqual([[FIRST]]));
    expect(screen.getByAltText('가게')).toHaveAttribute('src', FIRST);
    const restored = preflight.mock.calls.length;
    fireEvent.error(screen.getByAltText('가게'));
    fireEvent(window, new Event('online'));
    await flush();
    expect(detachedChecks()).toEqual([[FIRST]]);
    expect(preflight).toHaveBeenCalledTimes(restored);
});

it('drops disconnected retries after a source change, fallback success or unmount', async () => {
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const view = render(<LoadingAntImage src={FIRST} alt="가게" />);
    fireEvent.error(screen.getByAltText('가게'));
    view.rerender(<LoadingAntImage src={SECOND} alt="가게" />);
    const image = screen.getByAltText('가게');
    fireEvent.error(image);
    Object.defineProperty(image, 'naturalWidth', { value: 200, configurable: true });
    const count = preflight.mock.calls.length;
    online.mockReturnValue(true);
    fireEvent(window, new Event('online'));
    await flush();
    expect(screen.getByAltText('가게')).toHaveAttribute('src', SECOND);
    expect(preflight).toHaveBeenCalledTimes(count);
    online.mockReturnValue(false);
    fireEvent.error(image);
    view.unmount();
    online.mockReturnValue(true);
    fireEvent(window, new Event('online'));
    await flush();
    expect(preflight).toHaveBeenCalledTimes(count);
});
