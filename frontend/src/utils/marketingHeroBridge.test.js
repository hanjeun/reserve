import { afterEach, expect, it, vi } from 'vitest';
import { createHeroPlayback, placeHeroHandoff } from '../../../marketing/src/heroBridge';
import { installMarketingScenes } from '../../../marketing/src/scenes';
import { createPreviewPlayback } from '../../../marketing/service-preview/playback';
import { installServicePreviews } from '../../../marketing/src/servicePreviews';

const cleanups = [];
afterEach(() => { cleanups.splice(0).forEach(cleanup => cleanup()); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); document.body.innerHTML = ''; });

function mediaElement(allowReset = false) {
    const media = document.createElement('video');
    let paused = true, currentTime = 3.5;
    Object.defineProperties(media, {
        paused: { get: () => paused },
        currentTime: { get: () => currentTime, set: value => {
            if (!allowReset || value !== 0) throw new Error('Playback must not seek');
            currentTime = value;
        } },
    });
    media.play = vi.fn(() => { paused = false; return Promise.resolve(); });
    media.pause = vi.fn(() => { paused = true; });
    return media;
}

it('재생 요청을 겹치지 않고 스크롤 중에도 영상 시각을 직접 바꾸지 않아요', async () => {
    const media = mediaElement(), player = createHeroPlayback(media, vi.fn());
    cleanups.push(player.dispose);
    player.setVisible(true); player.setVisible(true); await Promise.resolve(); player.setVisible(true);
    expect(media.play).toHaveBeenCalledTimes(1);
    expect(media.currentTime).toBe(3.5); expect(player.finished).toBe(false);
});

it('숨긴 영상은 쉬고 돌아오면 이어 재생하되 끝난 영상은 반복하지 않아요', async () => {
    const media = mediaElement(), player = createHeroPlayback(media, vi.fn());
    cleanups.push(player.dispose);
    player.setVisible(true); await Promise.resolve(); player.setVisible(false);
    expect(media.pause).toHaveBeenCalledTimes(1);
    player.setVisible(true); await Promise.resolve();
    expect(media.play).toHaveBeenCalledTimes(2);
    media.dispatchEvent(new Event('ended'));
    player.setVisible(false); player.setVisible(true);
    expect(player.finished).toBe(true); expect(media.play).toHaveBeenCalledTimes(2);
});

it('자동 재생 거절은 정적 화면으로 전환하고 재생 요청을 반복하지 않아요', async () => {
    const media = mediaElement(); media.play.mockRejectedValue(new Error('NotAllowed'));
    const changed = vi.fn(), player = createHeroPlayback(media, changed); cleanups.push(player.dispose);
    player.setVisible(true); await Promise.resolve(); player.setVisible(true);
    expect(player.failed).toBe(true); expect(changed).toHaveBeenCalledTimes(1);
    expect(media.play).toHaveBeenCalledTimes(1);
});

it('오래 멈춘 영상과 종료한 재생기는 대기나 타이머를 남기지 않아요', () => {
    vi.useFakeTimers();
    const media = mediaElement(), player = createHeroPlayback(media, vi.fn());
    player.setVisible(true); vi.advanceTimersByTime(7000);
    media.dispatchEvent(new Event('timeupdate')); vi.advanceTimersByTime(7000);
    expect(player.failed).toBe(false);
    vi.advanceTimersByTime(1000); expect(player.failed).toBe(true);
    player.dispose(); expect(vi.getTimerCount()).toBe(0);
});

it.each([
    { width: 1088, height: 720, frame: [400, 40, 310, 310 * 920 / 450] },
    { width: 720, height: 1200, frame: [135, 150, 450, 920] },
])('영상 마지막 기기와 웹 기기의 시작 영역이 정확히 같아요 ($width)', profile => {
    document.body.innerHTML = '<section><video data-hero-video></video><figure class="marketing-device"><div class="marketing-phone" style="width:300px;height:614px"></div></figure></section>';
    const scene = document.querySelector('section'); scene.dataset.heroFrame = JSON.stringify(profile);
    scene.querySelector('video').getBoundingClientRect = () => ({ left: 40, top: 64, width: profile.width, height: profile.height });
    scene.querySelector('figure').getBoundingClientRect = () => ({ left: 100, top: 100 });
    placeHeroHandoff(scene, 0);
    const phone = scene.querySelector('.marketing-phone');
    const [sx, , , sy, x, y] = phone.style.transform.slice(7, -1).split(',').map(Number);
    expect(x + 100).toBeCloseTo(profile.frame[0] + 40);
    expect(y + 100).toBeCloseTo(profile.frame[1] + 64);
    expect(sx * 300).toBeCloseTo(profile.frame[2]); expect(sy * 614).toBeCloseTo(profile.frame[3]);
    placeHeroHandoff(scene, 1); expect(phone.style.transform).toBe('');
});

function heroStory() {
    document.body.innerHTML = '<header class="marketing-header"></header><section class="marketing-scene" data-hero-story>'
        + '<div class="marketing-hero-content"></div><div data-hero-handoff inert><div data-scene-index><figure class="marketing-device">'
        + '<div class="marketing-phone" style="width:300px;height:614px"><iframe></iframe></div></figure></div></div></section>';
    const scene = document.querySelector('section'), media = mediaElement(true), idle = mediaElement();
    media.dataset.heroVideo = ''; idle.dataset.heroIdle = ''; scene.append(idle, media);
    scene.dataset.heroFrame = JSON.stringify({ width: 1088, height: 720, frame: [400, 40, 310, 310 * 920 / 450] });
    const available = window.innerHeight - 64;
    scene.getClientRects = () => [{}];
    let phase = 0;
    scene.getBoundingClientRect = () => ({ top: 64 - available * phase, bottom: 64 + available * (2 - phase), height: available * 2 });
    document.querySelector('header').getBoundingClientRect = () => ({ height: 64 });
    media.getBoundingClientRect = () => ({ left: 0, top: 64, width: 1088, height: 720 });
    scene.querySelector('figure').getBoundingClientRect = () => ({ left: 100, top: 100 });
    let now = 0, next = 0; const frames = new Map();
    vi.spyOn(window.performance, 'now').mockImplementation(() => now);
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => { frames.set(++next, callback); return next; });
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(id => frames.delete(id));
    const step = (elapsed = 50) => { now += elapsed; const work = [...frames.values()]; frames.clear(); work.forEach(callback => callback(now)); };
    const scroll = value => { phase = value; window.dispatchEvent(new Event('scroll')); step(); };
    cleanups.push(installMarketingScenes(document, Object.assign(new EventTarget(), { matches: false })));
    const handoff = scene.querySelector('[data-hero-handoff]'), iframe = scene.querySelector('iframe');
    return { scene, media, idle, handoff, iframe, step, scroll };
}

it('대기 영상만 반복하고 스크롤 후 종료·그리기를 기다리며 위로 돌아오면 같은 체험을 보존해요', () => {
    const { scene, media, idle, handoff, iframe, step, scroll } = heroStory();
    step(); expect(handoff.dataset.ready).toBe('false');
    expect(scene.dataset.playbackState).toBe('idle');
    expect(idle.play).toHaveBeenCalledTimes(1);
    expect(media.play).not.toHaveBeenCalled();
    scroll(.99);
    expect(handoff.dataset.ready).toBe('true'); expect(handoff.inert).toBe(true);
    expect(idle.pause).toHaveBeenCalledTimes(1); expect(media.play).toHaveBeenCalledTimes(1);
    expect(scene.style.getPropertyValue('--hero-film-opacity')).toBe('1.0000');
    media.dispatchEvent(new Event('ended')); step();
    expect(handoff.dataset.ready).toBe('true'); expect(handoff.inert).toBe(true);
    iframe.dataset.previewReady = 'true';
    document.dispatchEvent(new Event('reserve:service-preview-ready')); step();
    expect(scene.style.getPropertyValue('--hero-film-opacity')).toBe('1.0000');
    iframe.dataset.previewPainted = 'true';
    document.dispatchEvent(new Event('reserve:service-preview-ready')); step();
    expect(scene.style.getPropertyValue('--hero-handoff')).toBe('0.0000');
    for (let i = 0; i < 16; i++) step();
    expect(scene.style.getPropertyValue('--hero-film-opacity')).toBe('0.0000');
    expect(handoff.inert).toBe(false); expect(handoff.dataset.present).toBe('true');
    expect(scene.querySelectorAll('iframe')).toHaveLength(1); expect(media.play).toHaveBeenCalledTimes(1);
    scroll(0);
    expect(scene.dataset.playbackState).toBe('idle');
    expect(scene.style.getPropertyValue('--hero-reveal-opacity')).toBe('0');
    expect(scene.style.getPropertyValue('--hero-film-opacity')).toBe('1.0000');
    expect(media.currentTime).toBe(0); expect(handoff.inert).toBe(true);
    expect(idle.play).toHaveBeenCalledTimes(2);
    media.dispatchEvent(new Event('ended'));
    scroll(.99);
    expect(media.play).toHaveBeenCalledTimes(2);
    expect(handoff.inert).toBe(true); expect(scene.querySelector('iframe')).toBe(iframe);
    expect(iframe.dataset.previewPainted).toBe('true');
});

it('체험 준비가 지연돼도 마지막 영상에 갇히지 않고 위로 돌아오면 인물 장면을 열어요', () => {
    const { scene, media, handoff, step, scroll } = heroStory();
    scroll(.99);
    media.dispatchEvent(new Event('ended')); step();
    expect(scene.dataset.playbackState).toBe('preparing');
    window.dispatchEvent(new Event('scroll')); step(12_100);
    expect(handoff.inert).toBe(false);
    expect(scene.dataset.playbackState).toBe('unavailable');
    expect(scene.style.getPropertyValue('--hero-film-opacity')).toBe('0.0000');
    scroll(0);
    expect(scene.dataset.playbackState).toBe('idle');
    expect(handoff.inert).toBe(true);
});

it('레이아웃 전환으로 감춰진 대기 영상은 멈춰요', () => {
    const { scene, idle, media, step } = heroStory();
    step();
    expect(idle.play).toHaveBeenCalledTimes(1);
    scene.getClientRects = () => [];
    window.dispatchEvent(new Event('resize')); step();
    expect(idle.pause).toHaveBeenCalledTimes(1);
    expect(media.play).not.toHaveBeenCalled();
});

it('시연 문서가 보낸 준비 신호가 도착해야 골격을 내리고 예약 장면은 그리기 신호를 기다려요', () => {
    document.body.innerHTML = '<div data-hero-handoff data-ready="true"><iframe data-service-preview="booking" data-preview-src="/service-preview/index.html?scene=booking"></iframe></div>';
    const iframe = document.querySelector('iframe'), previews = installServicePreviews(document); cleanups.push(previews.dispose);
    const send = (origin, source, stage) => window.dispatchEvent(new MessageEvent('message', {
        origin, source, data: { type: `reserve:service-preview:${stage}` },
    }));
    iframe.dispatchEvent(new Event('load'));
    send('https://other.invalid', iframe.contentWindow, 'ready');
    send('null', window, 'painted');
    expect(iframe.dataset.previewReady).toBeUndefined();
    send('null', iframe.contentWindow, 'ready');
    expect(iframe.dataset.previewReady).toBe('true');
    expect(iframe.dataset.previewPainted).toBeUndefined();
    send('null', iframe.contentWindow, 'painted');
    expect(iframe.dataset.previewPainted).toBe('true');
});

it('유휴 시간에는 현재 레이아웃의 첫 탐색 시연만 준비하고 실제로 보일 때부터 응답을 기다려요', () => {
    vi.useFakeTimers();
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    vi.spyOn(document, 'readyState', 'get').mockReturnValue('complete');
    let idle, report;
    vi.stubGlobal('requestIdleCallback', callback => { idle = callback; return 1; });
    vi.stubGlobal('cancelIdleCallback', vi.fn());
    vi.stubGlobal('IntersectionObserver', class {
        constructor(callback) { report = callback; }
        observe() {}
        disconnect() {}
    });
    document.body.innerHTML = '<iframe data-service-preview="explore" data-preview-src="/hidden"></iframe>'
        + '<iframe data-service-preview="explore" data-preview-src="/explore"></iframe>'
        + '<iframe data-service-preview="qr" data-preview-src="/qr"></iframe>';
    const [hidden, first, next] = document.querySelectorAll('iframe');
    first.getBoundingClientRect = next.getBoundingClientRect = () => ({ top: window.innerHeight + 80, height: 500 });
    const previews = installServicePreviews(document);
    cleanups.push(previews.dispose);
    expect(first).not.toHaveAttribute('src');
    idle();
    expect(hidden).not.toHaveAttribute('src');
    expect(first).toHaveAttribute('src', '/explore');
    expect(next).not.toHaveAttribute('src');
    const loaded = first.contentWindow;
    vi.advanceTimersByTime(9000);
    expect(first.dataset.previewFailed).toBeUndefined();
    report([{ target: first, isIntersecting: true }]);
    expect(first.contentWindow).toBe(loaded);
    vi.advanceTimersByTime(8000);
    expect(first.dataset.previewFailed).toBe('true');
});

it('데이터 절약 모드는 가게 탐색 시연도 보일 때 불러와요', () => {
    vi.useFakeTimers();
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    vi.spyOn(document, 'readyState', 'get').mockReturnValue('complete');
    vi.stubGlobal('navigator', { connection: { saveData: true } });
    vi.stubGlobal('requestIdleCallback', undefined);
    let report;
    vi.stubGlobal('IntersectionObserver', class {
        constructor(callback) { report = callback; }
        observe() {}
        disconnect() {}
    });
    document.body.innerHTML = '<iframe data-service-preview="explore" data-preview-src="/explore"></iframe>';
    const first = document.querySelector('iframe');
    first.getBoundingClientRect = () => ({ top: window.innerHeight + 80, height: 500 });
    const previews = installServicePreviews(document);
    cleanups.push(previews.dispose);
    vi.advanceTimersByTime(1000);
    expect(first).not.toHaveAttribute('src');
    report([{ target: first, isIntersecting: true }]);
    expect(first).toHaveAttribute('src', '/explore');
});

function setupExplorePaint() {
    vi.useFakeTimers();
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    vi.spyOn(document, 'readyState', 'get').mockReturnValue('complete');
    let idle, report;
    const observe = vi.fn(), unobserve = vi.fn();
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    vi.stubGlobal('requestIdleCallback', vi.fn(callback => { idle = callback; return 1; }));
    vi.stubGlobal('cancelIdleCallback', vi.fn(() => { idle = undefined; }));
    vi.stubGlobal('IntersectionObserver', class {
        constructor(callback) { report = callback; }
        observe = observe;
        unobserve = unobserve;
        disconnect() {}
    });
    document.body.innerHTML = '<div class="marketing-feature-media reveal"><iframe data-service-preview="explore" data-preview-src="/explore" tabindex="-1"></iframe></div>';
    const frame = document.querySelector('iframe'), media = frame.parentElement;
    frame.getBoundingClientRect = () => ({ top: window.innerHeight + 80, height: 500 });
    const previews = installServicePreviews(document);
    cleanups.push(previews.dispose);
    const runIdle = () => { const job = idle; idle = undefined; job?.(); };
    runIdle();
    return { frame, media, previews, runIdle, report, observe, unobserve };
}

it('탐색 시연이 준비되는 동안에는 재생·초점을 막고 입력 즉시 같은 문서로 복귀해요', () => {
    const { frame, media, previews, runIdle, report, observe, unobserve } = setupExplorePaint();
    const source = frame.contentWindow;
    const send = vi.spyOn(source, 'postMessage');
    frame.dispatchEvent(new Event('load'));
    previews.preparePaint('erased');
    runIdle();
    expect(unobserve).toHaveBeenCalledWith(frame);
    expect(media.inert).toBe(true);
    expect(media.dataset.previewPaint).toBe('erased');
    window.dispatchEvent(new MessageEvent('message', { source, origin: 'null', data: { type: 'reserve:service-preview:ready' } }));
    expect(send).toHaveBeenLastCalledWith({ type: 'reserve:service-preview:active', active: false }, '*');
    vi.advanceTimersByTime(400);
    expect(media.inert).toBe(false);
    expect(media).not.toHaveAttribute('data-preview-paint');
    previews.preparePaint('typed');
    runIdle();
    expect(media.dataset.previewPaint).toBe('typed');
    window.dispatchEvent(new Event('wheel'));
    expect(media.inert).toBe(false);
    expect(media).not.toHaveAttribute('data-preview-paint');
    expect(observe).toHaveBeenCalledTimes(3);
    report([{ target: frame, isIntersecting: true }]);
    expect(send).toHaveBeenLastCalledWith({ type: 'reserve:service-preview:active', active: true }, '*');
    expect(frame.contentWindow).toBe(source);
    expect(frame.dataset.previewReady).toBe('true');
    expect(frame).not.toHaveAttribute('tabindex');
    previews.preparePaint('typed');
    runIdle();
    expect(unobserve).toHaveBeenCalledTimes(2);
});

it('문서 로드 전이나 터치·정리로 취소된 유휴 작업은 시연 위치를 바꾸지 않아요', () => {
    const { frame, media, previews, runIdle, unobserve } = setupExplorePaint();
    previews.preparePaint('erased');
    runIdle();
    frame.dispatchEvent(new Event('load'));
    previews.preparePaint('erased');
    window.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [{}] }));
    runIdle();
    expect(unobserve).not.toHaveBeenCalled();
    expect(window.cancelIdleCallback).toHaveBeenCalledTimes(1);
    window.dispatchEvent(Object.assign(new Event('touchend'), { touches: [] }));
    previews.preparePaint('typed');
    runIdle();
    expect(media.inert).toBe(true);
    previews.dispose();
    expect(media.inert).toBe(false);
    expect(media).not.toHaveAttribute('data-preview-paint');
});

it('스크롤이 멈췄을 때 보이는 시연만 시작하고 이미 열린 문서는 유지해요', () => {
    vi.useFakeTimers();
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    let report;
    vi.stubGlobal('IntersectionObserver', class {
        constructor(callback) { report = callback; }
        observe() {}
        disconnect() {}
    });
    document.body.innerHTML = '<section><iframe data-service-preview="explore" data-preview-src="/explore"></iframe></section>'
        + '<section><iframe data-service-preview="qr" data-preview-src="/qr"></iframe></section>';
    const [first, second] = document.querySelectorAll('iframe');
    const previews = installServicePreviews(document);
    const scroll = () => window.dispatchEvent(new Event('scroll'));
    const touch = (type, touches) => window.dispatchEvent(Object.assign(new Event(type), { touches }));
    touch('touchstart', [{}]);
    scroll();
    report([{ target: first, isIntersecting: true }]);
    previews.progress(first.parentElement, 0.4);
    vi.advanceTimersByTime(150);
    expect(first).not.toHaveAttribute('src');
    scroll();
    touch('touchend', []);
    document.documentElement.classList.add('marketing-scrolling');
    try {
        vi.advanceTimersByTime(200);
        expect(first).not.toHaveAttribute('src');
    } finally {
        document.documentElement.classList.remove('marketing-scrolling');
    }
    vi.advanceTimersByTime(80);
    scroll();
    report([{ target: first, isIntersecting: false }, { target: second, isIntersecting: true }]);
    vi.advanceTimersByTime(80);
    expect(first).not.toHaveAttribute('src');
    expect(second).not.toHaveAttribute('src');
    vi.advanceTimersByTime(20);
    expect(first).not.toHaveAttribute('src');
    expect(second).toHaveAttribute('src', '/qr');
    const loaded = second.contentWindow;
    scroll();
    report([{ target: first, isIntersecting: true }, { target: second, isIntersecting: false }]);
    report([{ target: second, isIntersecting: true }]);
    expect(second.contentWindow).toBe(loaded);
    previews.dispose();
    vi.advanceTimersByTime(8000);
    expect(first).not.toHaveAttribute('src');
    expect(second.dataset.previewFailed).toBeUndefined();
});

it('모바일에서 보이는 기기의 높이가 급변할 때만 한 번 보간하고 모션 줄이기를 지켜요', () => {
    vi.useFakeTimers();
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    vi.stubGlobal('innerWidth', 390);
    vi.stubGlobal('IntersectionObserver', undefined);
    const reduced = { matches: false };
    vi.stubGlobal('matchMedia', () => reduced);
    let changed;
    vi.stubGlobal('ResizeObserver', class {
        constructor(callback) { changed = callback; }
        observe() {}
        disconnect() {}
    });
    document.body.innerHTML = '<div class="marketing-phone"><div class="marketing-phone-screen">'
        + '<iframe data-service-preview data-preview-src="about:blank"></iframe></div></div>';
    const screen = document.querySelector('.marketing-phone-screen');
    const phone = screen.parentElement, cancel = vi.fn();
    phone.animate = vi.fn(() => ({ cancel }));
    screen.querySelector('iframe').getBoundingClientRect = () => ({ top: 0, bottom: 100, height: 100 });
    const previews = installServicePreviews(document);
    cleanups.push(previews.dispose);
    const resize = scale => changed([{ target: screen, contentRect: { width: 402 * scale, height: 874 * scale } }]);
    resize(0.5);
    resize(0.51);
    expect(phone.animate).not.toHaveBeenCalled();
    resize(0.6);
    resize(0.6);
    window.dispatchEvent(new Event('resize'));
    expect(phone.animate).toHaveBeenCalledOnce();
    expect(Number(screen.style.getPropertyValue('--phone-scale'))).toBeCloseTo(0.6);
    reduced.matches = true;
    resize(0.5);
    expect(cancel).toHaveBeenCalledOnce();
    reduced.matches = false;
    vi.stubGlobal('innerWidth', 430);
    resize(0.7);
    expect(phone.animate).toHaveBeenCalledOnce();
});

it('보이는 기기의 크기를 먼저 맞추고 응답이 없으면 같은 미리보기를 다시 열 수 있어요', () => {
    vi.useFakeTimers();
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    let updateVisibility;
    vi.stubGlobal('IntersectionObserver', class {
        constructor(callback) { updateVisibility = callback; }
        observe() {}
        disconnect() {}
    });
    document.body.innerHTML = '<div class="marketing-phone-screen"><div class="marketing-phone-content">'
        + '<iframe data-service-preview="explore" data-preview-src="/service-preview/index.html?scene=explore"></iframe>'
        + '<button data-service-preview-retry>다시 불러오기</button></div></div>';
    const screen = document.querySelector('.marketing-phone-screen');
    Object.defineProperties(screen, { clientWidth: { value: 201 }, clientHeight: { value: 437 } });
    const iframe = screen.querySelector('iframe');
    const previews = installServicePreviews(document);
    cleanups.push(previews.dispose);
    expect(screen.dataset.sizeReady).toBe('true');
    expect(screen.style.getPropertyValue('--phone-scale')).toBe('0.5');
    expect(iframe).not.toHaveAttribute('src');

    updateVisibility([{ target: iframe, isIntersecting: true }]);
    expect(iframe).toHaveAttribute('src', '/service-preview/index.html?scene=explore');
    vi.advanceTimersByTime(8000);
    expect(iframe.dataset.previewFailed).toBe('true');
    screen.querySelector('button').click();
    expect(iframe.dataset.previewFailed).toBeUndefined();
    expect(iframe.dataset.started).toBe('true');
    window.dispatchEvent(new MessageEvent('message', {
        origin: 'null', source: iframe.contentWindow, data: { type: 'reserve:service-preview:ready' },
    }));
    vi.advanceTimersByTime(8000);
    expect(iframe.dataset.previewReady).toBe('true');
    expect(iframe.dataset.previewFailed).toBeUndefined();
});

it('탐색 시연이 끝나도 보기·지도 도구가 있는 첫 줄을 유지하고 직접 스크롤을 우선해요', () => {
    document.body.innerHTML = '<div id="root"></div>';
    Object.defineProperty(document.documentElement, 'scrollHeight', { configurable: true, value: 2000 });
    cleanups.push(() => { delete document.documentElement.scrollHeight; });
    let draw;
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => { draw = callback; return 1; });
    const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    const playback = createPreviewPlayback(window, { scene: 'explore' });
    cleanups.push(playback.dispose);
    playback.setActive(true);
    playback.setProgress(1);
    draw();
    expect(scroll).toHaveBeenCalledExactlyOnceWith({ top: 0, behavior: 'instant' });

    window.dispatchEvent(new Event('wheel'));
    playback.setProgress(0.5);
    draw();
    expect(scroll).toHaveBeenCalledTimes(1);
});

it('글꼴과 예약 폼의 시작 위치를 맞춘 뒤에만 실제 그리기 신호를 보내요', async () => {
    document.body.innerHTML = '<div id="root"><section class="reserve-store-action-panel"><form></form></section></div>';
    let resolveFonts, position = 0, next = 0; const frames = new Map();
    const fontReady = new Promise(resolve => { resolveFonts = resolve; });
    Object.defineProperty(document.documentElement, 'scrollHeight', { configurable: true, value: 2000 });
    cleanups.push(() => { delete document.documentElement.scrollHeight; });
    vi.spyOn(window, 'scrollY', 'get').mockImplementation(() => position);
    vi.spyOn(window, 'scrollTo').mockImplementation(({ top }) => { position = top; });
    document.querySelector('section').getBoundingClientRect = () => ({ top: 300 - position });
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => { frames.set(++next, callback); return next; });
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(id => frames.delete(id));
    const post = vi.spyOn(window.parent, 'postMessage').mockImplementation(() => {});
    const run = () => { const work = [...frames.values()]; frames.clear(); work.forEach(callback => callback(0)); };
    const playback = createPreviewPlayback(window, { scene: 'booking', transport: {}, client: {}, setQrOpen: vi.fn(), fontReady });
    cleanups.push(playback.dispose);
    playback.setActive(true); run();
    expect(position).toBe(100); expect(post).not.toHaveBeenCalled();
    resolveFonts(); await Promise.resolve(); run(); run(); run();
    expect(post).toHaveBeenCalledExactlyOnceWith({ type: 'reserve:service-preview:painted' }, new URL(document.baseURI).origin);
});

it('예약의 QR 도구가 나타난 뒤에만 시연 모달을 열고 직접 조작을 우선해요', async () => {
    document.body.innerHTML = '<div id="root"></div>';
    const frames = new Map();
    let next = 0;
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => { frames.set(++next, callback); return next; });
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(id => frames.delete(id));
    const runFrame = () => { const work = [...frames.values()]; frames.clear(); work.forEach(callback => callback(0)); };
    const setQrOpen = vi.fn();
    const playback = createPreviewPlayback(window, { scene: 'qr', transport: {}, client: {}, setQrOpen });
    cleanups.push(playback.dispose);
    playback.setActive(true);
    playback.setProgress(0.6);
    runFrame();
    expect(setQrOpen).not.toHaveBeenCalled();

    document.getElementById('root').innerHTML = '<button>QR</button>';
    await Promise.resolve();
    runFrame();
    expect(setQrOpen).toHaveBeenCalledExactlyOnceWith(true);

    window.dispatchEvent(new Event('pointerdown'));
    playback.setProgress(0);
    runFrame();
    expect(setQrOpen).toHaveBeenCalledTimes(1);
});
