import { readFileSync } from 'node:fs';
import postcss from 'postcss';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { installMarketingScroll } from '../../../marketing/src/scroll.js';
import { MARKETING_PREVIEW_EDITS } from '../../../marketing/src/viewport.js';
import { installMarketingTooltips } from '../../../marketing/src/tooltips.js';

let cleanup;
let motion;
let position;
let heights;
let callbacks;
let nextFrame;
const main = () => document.querySelector('main');
const wheel = (target = main(), options = {}) => {
    const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 100, ...options });
    target.dispatchEvent(event);
    return event;
};
const frame = time => {
    const pending = [...callbacks.values()];
    callbacks.clear();
    pending.forEach(callback => callback(time));
};
const swipe = (type, point) => {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, type === 'touchend' ? 'changedTouches' : 'touches', { value: [point] });
    main().dispatchEvent(event);
    return event;
};

beforeEach(() => {
    vi.useFakeTimers();
    position = 0;
    heights = [700, 700, 700];
    callbacks = new Map();
    nextFrame = 0;
    document.body.innerHTML = '<header class="marketing-header"><a href="/" data-scroll-top>RESERVE</a></header><main>'
        + heights.map((_, index) => `<section class="marketing-scene" data-index="${index}"><textarea></textarea></section>`).join('') + '</main><footer></footer>';
    Object.defineProperty(document.documentElement, 'scrollHeight', { configurable: true, get: () => 64 + heights.reduce((sum, height) => sum + height, 0) + 300 });
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(764);
    vi.spyOn(window, 'scrollY', 'get').mockImplementation(() => position);
    vi.spyOn(window, 'scrollTo').mockImplementation((_, y) => { position = y; });
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => { callbacks.set(++nextFrame, callback); return nextFrame; });
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(id => callbacks.delete(id));
    vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([{}]);
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function () {
        if (this.tagName === 'HEADER') return { top: 0, height: 64 };
        const index = this.tagName === 'FOOTER' ? heights.length : Number(this.dataset.index ?? 0);
        return { top: 64 + heights.slice(0, index).reduce((sum, height) => sum + height, 0) - position, height: heights[index] ?? 300 };
    });
    motion = new EventTarget();
    motion.matches = false;
    cleanup = installMarketingScroll(document, motion);
});

afterEach(() => {
    cleanup();
    document.body.innerHTML = '';
    document.documentElement.removeAttribute('data-marketing-preview-editing');
    delete document.documentElement.scrollHeight;
    vi.useRealTimers();
    vi.restoreAllMocks();
});

it('터치와 좁은 화면에서도 장면 정착을 유지하고 모션 줄이기를 존중해요', () => {
    const css = postcss.parse(readFileSync('../marketing/site.css', 'utf8'));
    const rootSnaps = [];
    css.walkDecls('scroll-snap-type', declaration => {
        if (declaration.parent.selectors.includes('html')) {
            rootSnaps.push([declaration.parent.parent.params?.replaceAll(' ', '') || '', declaration.value]);
        }
    });
    expect(rootSnaps).toEqual([['', 'y mandatory'], ['(prefers-reduced-motion:reduce)', 'none']]);
});

it('모바일 소개 장면은 키보드 고정 높이, 현재 가용 높이, 기본 높이 순으로 적용하고 긴 내용은 자르지 않는다', () => {
    const css = postcss.parse(readFileSync('../marketing/site.css', 'utf8'));
    const mobile = {};
    css.walkDecls(declaration => {
        const rule = declaration.parent;
        if (rule.selector === 'html' || rule.selector === '.marketing-feature' && rule.parent.params === '(max-width:768px)') {
            mobile[declaration.prop] = declaration.value;
        }
    });
    expect(mobile['--marketing-scene-viewport']).toBe('var(--marketing-preview-viewport-height,var(--marketing-visible-height,var(--marketing-layout-height,100svh)))');
    expect(mobile['--marketing-content-height']).toBe('var(--marketing-scene-viewport)');
    expect(mobile['min-height']).toContain('var(--marketing-scene-viewport)');
    expect(mobile.height).toBe('auto');
    expect(mobile['--marketing-feature-padding']).toContain('env(safe-area-inset-bottom');
});

it('정적 소개 아이콘도 마우스와 키보드로 설명을 확인하고 Escape로 닫아요', () => {
    main().innerHTML = '<a class="reserve-header-search" aria-label="회원가입"><svg></svg></a>'
        + '<button class="bounce-arrow" aria-label="다음 소개 보기"></button><a class="reserve-social" aria-label="GitHub"></a>';
    const dispose = installMarketingTooltips(document);
    const tooltip = document.querySelector('[role="tooltip"]');
    try {
        for (const icon of main().children) {
            (icon.firstChild || icon).dispatchEvent(new MouseEvent('pointerover', { bubbles: true }));
            vi.advanceTimersByTime(210);
            expect(tooltip.hidden).toBe(false);
            expect(tooltip.textContent).toBe(icon.getAttribute('aria-label'));
            document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
            expect(tooltip.hidden).toBe(true);
            expect(icon.hasAttribute('aria-describedby')).toBe(false);
        }
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' }));
        main().firstChild.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
        expect(tooltip.textContent).toBe('회원가입');
        expect(tooltip.hidden).toBe(false);
    } finally {
        dispose();
    }
});

it('settles one scene per wheel gesture and absorbs its remaining momentum', () => {
    expect(wheel().defaultPrevented).toBe(true);
    frame(0); frame(140);
    expect(position).toBeGreaterThan(350);
    expect(position).toBeLessThan(700);
    wheel(); frame(280);
    expect(position).toBeLessThan(700);
    frame(420);
    expect(position).toBe(700);
    expect(wheel().defaultPrevented).toBe(true);
    expect(callbacks.size).toBe(0);
    vi.advanceTimersByTime(160);
    wheel(); frame(450); frame(870);
    expect(position).toBe(1400);
});

it('allows tall scene content to scroll naturally before leaving its lower boundary', () => {
    heights[1] = 1400;
    position = 700;
    expect(wheel().defaultPrevented).toBe(false);
    expect(callbacks.size).toBe(0);
    position = 1400;
    expect(wheel().defaultPrevented).toBe(true);
    frame(0); frame(420);
    expect(position).toBe(2100);
});

it('leaves text input, nested scrolling, horizontal scrolling and pinch zoom native', () => {
    expect(wheel(document.querySelector('textarea')).defaultPrevented).toBe(false);
    expect(wheel(main(), { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(wheel(main(), { deltaX: 200 }).defaultPrevented).toBe(false);
    const nested = document.createElement('div');
    nested.style.overflowY = 'auto';
    Object.defineProperties(nested, { scrollHeight: { value: 500 }, clientHeight: { value: 100 } });
    main().append(nested);
    expect(wheel(nested).defaultPrevented).toBe(false);
    expect(callbacks.size).toBe(0);
});

it('scrolls the logo to the top with intermediate frames instead of reloading the document', () => {
    position = 1400;
    const event = new MouseEvent('click', { bubbles: true, cancelable: true });
    document.querySelector('[data-scroll-top]').dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    frame(0); frame(210);
    expect(position).toBeGreaterThan(0);
    expect(position).toBeLessThan(700);
    frame(420);
    expect(position).toBe(0);
    expect(document.documentElement).not.toHaveClass('marketing-scrolling');
});

it('keeps a mobile section tap aligned when the browser bars change height', () => {
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(390);
    const target = document.querySelector('[data-index="1"]');
    target.id = 'next';
    const button = document.createElement('button');
    button.dataset.scrollTarget = target.id;
    main().prepend(button);

    button.click();
    frame(0); frame(180);
    expect(position).toBeGreaterThan(0);
    heights[0] = 780;
    window.dispatchEvent(new Event('resize'));
    frame(420);
    expect(target.getBoundingClientRect().top).toBe(64);
    expect(document.documentElement).not.toHaveClass('marketing-scrolling');
});

it('finishes a wheel transition while the layout height stays stable', () => {
    const style = document.documentElement.style;
    try {
        style.setProperty('--marketing-layout-height', '764px');
        wheel(); frame(0); frame(160);
        vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(712);
        window.dispatchEvent(new Event('resize'));
        frame(420);
        expect(position).toBe(700);
        expect(document.documentElement).not.toHaveClass('marketing-scrolling');
    } finally {
        style.removeProperty('--marketing-layout-height');
    }
});

it('이동 도중 도구 모음이 접혀도 다음 장면 시작에 정착한다', () => {
    const style = document.documentElement.style;
    try {
        style.setProperty('--marketing-layout-height', '764px');
        wheel(); frame(0); frame(180);
        heights[0] = 790;
        vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(854);
        window.dispatchEvent(new Event('resize'));
        frame(420);
        expect(position).toBe(790);
        expect(document.documentElement).not.toHaveClass('marketing-scrolling');
    } finally {
        style.removeProperty('--marketing-layout-height');
    }
});

it('가로 화면에서 시연이 헤더 아래에 다 들어가지 않으면 장면을 건너뛰지 않고 스크롤을 허용한다', () => {
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(390);
    const device = document.createElement('figure');
    device.dataset.marketingScrollStop = '';
    device.getBoundingClientRect = () => ({ top: 100, height: 360 });
    document.querySelector('[data-index="0"]').append(device);
    expect(wheel().defaultPrevented).toBe(false);
    expect(callbacks.size).toBe(0);
});

it('moves to the built mobile rail target while the current title is typing', () => {
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(390);
    main().innerHTML = `
        <div class="marketing-desktop"><div class="marketing-home">
            <section class="marketing-scene" id="section-faq" data-index="0"></section>
        </div></div>
        <div class="marketing-mobile"><div class="marketing-home">
            <nav data-marketing-scene-nav><button data-scroll-target="mobile-section-faq"><span></span></button></nav>
            <section class="marketing-scene" data-index="0"><h2 data-marketing-section-title data-typing-state="typing">미리보기</h2></section>
            <section class="marketing-scene" id="mobile-section-faq" data-index="2"></section>
        </div></div>`;
    const desktop = main().querySelector('.marketing-desktop section');
    desktop.getClientRects = () => [];
    main().querySelector('h2').getBoundingClientRect = () => ({ top: 100, bottom: 132, height: 32 });
    const target = document.getElementById('mobile-section-faq');
    main().querySelector('nav span').click();
    frame(0); frame(420);
    expect(target.getBoundingClientRect().top).toBe(64);
    expect(position).toBe(1400);
});

it('cancels scene motion on preview editing and leaves its scroll input native', () => {
    wheel(); frame(0);
    document.documentElement.setAttribute('data-marketing-preview-editing', '');
    document.dispatchEvent(new Event(MARKETING_PREVIEW_EDITS));
    expect(callbacks.size).toBe(0);
    expect(wheel().defaultPrevented).toBe(false);
    document.documentElement.removeAttribute('data-marketing-preview-editing');
    expect(wheel().defaultPrevented).toBe(true);
});

it('keeps scrolling native and returns to the top immediately under reduced motion', () => {
    motion.matches = true;
    expect(wheel().defaultPrevented).toBe(false);
    position = 1400;
    document.querySelector('[data-scroll-top]').click();
    expect(position).toBe(0);
    expect(callbacks.size).toBe(0);
});

it('cancels an unfinished transition on keyboard input, viewport changes and page suspension', () => {
    for (const event of [new KeyboardEvent('keydown', { key: 'PageDown' }), new Event('resize'), new Event('pagehide')]) {
        wheel(); frame(0);
        (event.type === 'keydown' ? document : window).dispatchEvent(event);
        expect(callbacks.size).toBe(0);
        expect(document.documentElement).not.toHaveClass('marketing-scrolling');
    }
});

it('스와이프 중 시작한 다음 제목의 타이핑은 진행 중인 이동을 끊지 않아요', () => {
    main().children[1].innerHTML = '<h2 data-marketing-section-title data-typing-state="pending">가게 운영</h2>';
    const heading = main().querySelector('h2');
    heading.getBoundingClientRect = () => ({ top: 800 - position, bottom: 880 - position, height: 80 });
    swipe('touchstart', { clientX: 30, clientY: 600 });
    position = 380;
    heading.dataset.typingState = 'typing';
    expect(swipe('touchmove', { clientX: 32, clientY: 220 }).defaultPrevented).toBe(false);
    swipe('touchend', { clientX: 32, clientY: 210 });
    position = 700;
    swipe('touchstart', { clientX: 30, clientY: 440 });
    expect(swipe('touchmove', { clientX: 30, clientY: 340 }).defaultPrevented).toBe(true);
    heading.dataset.typingState = 'complete';
    expect(swipe('touchmove', { clientX: 30, clientY: 220 }).defaultPrevented).toBe(false);
});

it('leaves touch inertia and snapping native after cancelling a wheel transition', () => {
    wheel(); frame(0);
    swipe('touchstart', { clientX: 50, clientY: 500 });
    expect(callbacks.size).toBe(0);
    position = 300;
    swipe('touchend', { clientX: 55, clientY: 100 });
    frame(0); frame(420);
    expect(position).toBe(300);
    expect(callbacks.size).toBe(0);
    swipe('touchstart', { clientX: 50, clientY: 500 });
    swipe('touchend', { clientX: 300, clientY: 480 });
    expect(callbacks.size).toBe(0);
});

it('aligns a complete device inside a tall scene before advancing', () => {
    heights[1] = 1000;
    const device = document.createElement('figure');
    device.dataset.marketingScrollStop = '';
    device.getBoundingClientRect = () => ({ top: 64 + 980 - position, height: 600 });
    document.querySelector('[data-index="1"]').append(device);
    position = 700;
    expect(wheel().defaultPrevented).toBe(true);
    frame(0); frame(420);
    expect(position).toBe(930);
    vi.advanceTimersByTime(160);
    wheel(); frame(450); frame(870);
    expect(position).toBe(1700);
});

it('영상이 재생되거나 체험을 준비할 때 전진 입력을 넘기지 않고 뒤로 이동은 유지해요', () => {
    const hero = document.querySelector('[data-index="0"]');
    hero.dataset.heroStory = '';
    hero.getBoundingClientRect = () => ({ top: -600, bottom: 764, height: 1364 });
    for (const state of ['playing', 'preparing', 'transition']) {
        hero.dataset.playbackState = state;
        expect(wheel().defaultPrevented).toBe(true);
        const key = new KeyboardEvent('keydown', { key: 'PageDown', bubbles: true, cancelable: true });
        document.body.dispatchEvent(key); expect(key.defaultPrevented).toBe(true);
        const back = new KeyboardEvent('keydown', { key: 'PageUp', bubbles: true, cancelable: true });
        document.body.dispatchEvent(back); expect(back.defaultPrevented).toBe(false);
        expect(callbacks.size).toBe(0);
        vi.advanceTimersByTime(160);
    }
    hero.dataset.playbackState = 'unavailable';
    expect(wheel().defaultPrevented).toBe(false);
    expect(callbacks.size).toBe(0);
});

it('짧은 휠로 영상 전환 지점에 정착하고 반대 방향으로 첫 장면을 복원해요', () => {
    const hero = document.querySelector('[data-index="0"]');
    hero.dataset.heroStory = '';
    hero.dataset.playbackState = 'idle';
    heights[0] = 1470;
    hero.getBoundingClientRect = () => ({ top: 64 - position, bottom: 1534 - position, height: 1470 });
    expect(wheel(main(), { deltaY: 32 }).defaultPrevented).toBe(true);
    frame(0); frame(420);
    expect(position).toBe(770);
    expect(wheel(main(), { deltaY: 180 }).defaultPrevented).toBe(true);
    expect(callbacks.size).toBe(0);
    expect(wheel(main(), { deltaY: -32 }).defaultPrevented).toBe(true);
    frame(450); frame(870);
    expect(position).toBe(0);
});
