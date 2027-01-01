import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { installMarketingViewport, isMarketingPreviewEditing, marketingSceneBounds, marketingViewportHeight } from '../../../marketing/src/viewport.js';

let controls, viewport, iframe, phone, position, width, frames;
const layout = () => {
    const pending = [...frames.values()];
    frames.clear();
    pending.forEach(update => update());
};
const resize = (height, offsetTop = 0) => {
    Object.assign(viewport, { height, offsetTop });
    viewport.dispatchEvent(new Event('resize'));
    layout();
};

beforeEach(() => {
    vi.useFakeTimers();
    position = 700;
    width = 390;
    frames = new Map();
    let nextFrame = 0;
    viewport = Object.assign(new EventTarget(), { height: 764, scale: 1, offsetTop: 0 });
    vi.stubGlobal('visualViewport', viewport);
    vi.stubGlobal('matchMedia', query => ({ matches: query === '(pointer: coarse)' }));
    vi.spyOn(window, 'innerWidth', 'get').mockImplementation(() => width);
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(764);
    vi.spyOn(window, 'scrollY', 'get').mockImplementation(() => position);
    vi.spyOn(window, 'scrollTo').mockImplementation(({ top }) => { position = top; });
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => { frames.set(++nextFrame, callback); return nextFrame; });
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(id => frames.delete(id));
    document.body.innerHTML = '<header class="marketing-header"></header><section class="marketing-scene">'
        + '<div class="marketing-phone"><iframe data-service-preview></iframe></div></section><footer></footer>';
    iframe = document.querySelector('iframe');
    phone = document.querySelector('.marketing-phone');
    Object.defineProperty(phone, 'offsetWidth', { value: 210 });
    document.querySelector('header').getBoundingClientRect = () => ({ height: 64 });
    document.querySelector('section').getBoundingClientRect = () => ({ top: 764 - position, bottom: 1464 - position });
    controls = installMarketingViewport(document);
});

afterEach(() => {
    controls.dispose();
    document.body.innerHTML = '';
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
});

it('keeps the layout steady across toolbar changes and remeasures on rotation and large resizes', () => {
    const layoutHeight = () => document.documentElement.style.getPropertyValue('--marketing-layout-height');
    const changeWindow = height => {
        vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(height);
        window.dispatchEvent(new Event('resize'));
        resize(height);
    };
    expect(layoutHeight()).toBe('764px');
    changeWindow(712);
    expect(layoutHeight()).toBe('764px');
    expect(marketingViewportHeight(document)).toBe(712);
    width = 844;
    changeWindow(390);
    expect(layoutHeight()).toBe('390px');
    changeWindow(620);
    expect(layoutHeight()).toBe('620px');
    expect(window.scrollTo).not.toHaveBeenCalled();
    controls.dispose();
    changeWindow(820);
    expect(layoutHeight()).toBe('');
});

it('앞 장면 세 개가 늘어나거나 줄어도 정착한 장면의 시작점을 헤더 아래에 유지해요', () => {
    position = 2100;
    const style = document.documentElement.style;
    const scene = document.querySelector('section');
    scene.getBoundingClientRect = () => {
        const height = (parseFloat(style.getPropertyValue('--marketing-visible-height')) || 764) - 64;
        const top = 64 + 3 * height - position;
        return { top, bottom: top + height, height };
    };
    resize(854);
    expect(position).toBe(2370);
    resize(764);
    expect(position).toBe(2100);
    position -= 250;
    resize(854);
    expect(position).toBe(1850);
    expect(window.scrollTo).toHaveBeenCalledTimes(2);
});

it('바가 열릴 때 이미 푸터 끝에 있던 경우만 끝을 따라가요', () => {
    const root = document.documentElement;
    vi.spyOn(root, 'scrollHeight', 'get').mockReturnValue(2000);
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(712);
    position = 2000 - 764;
    resize(712);
    expect(position).toBe(2000 - 712);
    position -= 40;
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(696);
    resize(696);
    expect(position).toBe(2000 - 712 - 40);
    expect(window.scrollTo).toHaveBeenCalledTimes(1);
});

it('보이는 영역만 작아지면 헤더와 푸터에 각각 가려지는 만큼만 반영해요', () => {
    const top = () => document.documentElement.style.getPropertyValue('--marketing-toolbar-top');
    const bottom = () => document.querySelector('footer').style.getPropertyValue('--marketing-toolbar-bottom');
    const visible = () => document.documentElement.style.getPropertyValue('--marketing-visible-height');
    resize(712, 12);
    expect([top(), bottom()]).toEqual(['12px', '40px']);
    expect(visible()).toBe('712px');
    expect(document.documentElement.style.getPropertyValue('--marketing-layout-height')).toBe('764px');
    expect(window.scrollTo).not.toHaveBeenCalled();
    resize(764);
    expect([top(), bottom()]).toEqual(['0px', '0px']);
    expect(visible()).toBe('');
    resize(712, 12);
    controls.dispose();
    expect([top(), bottom(), visible()]).toEqual(['', '', '']);
});

it('브라우저 바가 접히면 작은 화면 기준을 유지하면서 장면은 늘어난 가용 높이를 쓴다', () => {
    const style = document.documentElement.style;
    const scene = () => style.getPropertyValue('--marketing-visible-height');
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(854);
    window.dispatchEvent(new Event('resize'));
    resize(854);
    expect(style.getPropertyValue('--marketing-layout-height')).toBe('764px');
    expect(scene()).toBe('854px');
    expect(marketingSceneBounds(document)).toEqual({ header: 64, bottom: 854, available: 790 });
    resize(764, 22);
    document.querySelector('header').getBoundingClientRect = () => ({ top: 22, height: 64 });
    expect(scene()).toBe('764px');
    expect(marketingSceneBounds(document)).toEqual({ header: 86, bottom: 786, available: 700 });
    expect(window.scrollTo).not.toHaveBeenCalled();
});

it('keeps the phone and scene stable during keyboard pan and restores the stage when the keyboard closes without blur', () => {
    controls.setEditing(iframe, true);
    expect(phone.style.getPropertyValue('--marketing-preview-phone-width')).toBe('210px');
    position = 1110;
    resize(450, 20);
    expect(marketingViewportHeight(document)).toBe(764);
    expect(position).toBe(994);
    expect(isMarketingPreviewEditing(document)).toBe(true);

    resize(820);
    expect(position).toBe(700);
    expect(isMarketingPreviewEditing(document)).toBe(false);
    expect(phone.style.getPropertyValue('--marketing-preview-phone-width')).toBe('');
    expect(marketingViewportHeight(document)).toBe(820);
    expect(document.documentElement.style.getPropertyValue('--marketing-visible-height')).toBe('820px');
});

it('does not adopt a keyboard resize queued ahead of the iframe focus message', () => {
    iframe.focus();
    expect(document.activeElement).toBe(iframe);
    resize(460);
    controls.setEditing(iframe, true);
    layout();
    expect(marketingViewportHeight(document)).toBe(764);
    controls.setEditing(iframe, false);
    layout();
    expect(isMarketingPreviewEditing(document)).toBe(true);
    resize(730);
    expect(isMarketingPreviewEditing(document)).toBe(false);
    expect(marketingViewportHeight(document)).toBe(730);
});

it('keeps pinch zoom native and releases the held layout on orientation change', () => {
    controls.setEditing(iframe, true);
    viewport.scale = 1.6;
    position = 1110;
    resize(410, 30);
    expect(position).toBe(1110);
    expect(window.scrollTo).not.toHaveBeenCalled();
    width = 620;
    window.dispatchEvent(new Event('resize'));
    layout();
    expect(isMarketingPreviewEditing(document)).toBe(false);
});
