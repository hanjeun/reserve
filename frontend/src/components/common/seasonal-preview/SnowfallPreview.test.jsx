import { createRef } from 'react';
import { act, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { targetFrameTime } from 'react-snowfall/lib/config.js';
import SnowfallPreview from './SnowfallPreview';
import SeasonalPreview from './SeasonalPreview';

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

const context = () => ({ clearRect: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(), arc: vi.fn(), fill: vi.fn() });

function setup(width) {
    const ctx = context();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx);
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(width);
    const height = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(780);
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    vi.stubGlobal('innerWidth', width);
    let resize;
    const disconnect = vi.fn();
    vi.stubGlobal('ResizeObserver', class {
        constructor(callback) { resize = callback; }
        observe() {}
        disconnect = disconnect;
    });
    vi.stubGlobal('requestAnimationFrame', vi.fn(() => 42));
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    return { ctx, height, resize: () => resize(), disconnect };
}

describe('겨울 눈 효과', () => {
    it.each([[390, 26], [1440, 48]])('%ipx 화면에서 처음 열거나 돌아온 구간에 바로 눈이 보인다', (width, count) => {
        const { ctx, disconnect } = setup(width);
        for (let i = 0; i < 2; i++) {
            ctx.arc.mockClear();
            const preview = render(<SnowfallPreview />);
            expect(ctx.arc).toHaveBeenCalledTimes(count);
            const [x, y, radius] = ctx.arc.mock.calls[0];
            expect(x).toBe(width / 2);
            expect(y).toBeGreaterThan(0);
            expect(y).toBeLessThan(780);
            expect(radius).toBeCloseTo(2.4);
            expect(ctx.fillStyle).toBe('#98bce8');
            requestAnimationFrame.mock.calls.at(-1)[0](performance.now() + 100);
            expect(ctx.arc.mock.calls[count][1]).toBeGreaterThan(y);
            preview.unmount();
            expect(cancelAnimationFrame).toHaveBeenCalledWith(42);
            expect(disconnect).toHaveBeenCalledTimes(i + 1);
        }
    });

    it('같은 크기에서는 다시 시작하지 않고 크기가 바뀌면 다음 프레임 전에 채운다', () => {
        const { ctx, height, resize } = setup(390);
        const preview = render(<SnowfallPreview />);
        resize();
        expect(ctx.fill).toHaveBeenCalledTimes(1);
        height.mockReturnValue(680);
        resize();
        expect(preview.getByTestId('SnowfallCanvas').height).toBe(680);
        expect(ctx.fill).toHaveBeenCalledTimes(2);
        expect(ctx.arc.mock.calls.at(-1)[1]).toBeGreaterThan(0);
        expect(ctx.arc.mock.calls.at(-1)[1]).toBeLessThan(680);
        preview.unmount();
    });

    it('눈송이가 경계를 넘는 동안 같은 원을 양쪽에 이어 그리고 다음 구간에서 계속 이동해요', () => {
        const { ctx: upper } = setup(390);
        vi.spyOn(performance, 'now').mockReturnValue(0);
        const fieldRef = createRef();
        const first = render(<SnowfallPreview index={0} fieldRef={fieldRef} />);
        const [x, y, radius] = upper.arc.mock.calls[0];
        const lower = context();
        Math.random.mockReturnValue(0.25);
        HTMLCanvasElement.prototype.getContext.mockReturnValue(lower);
        const second = render(<SnowfallPreview index={1} fieldRef={fieldRef} />);
        expect(requestAnimationFrame).toHaveBeenCalledTimes(1);
        const height = first.container.querySelector('canvas').height;
        const speed = (0.48 + 1.25) / 2;
        const wind = (-0.45 + 0.85) / 2;
        const frameAtEdge = (height - 1 - y) / speed;
        const advance = frames => {
            upper.arc.mockClear();
            lower.arc.mockClear();
            requestAnimationFrame.mock.calls.at(-1)[0](frames * targetFrameTime);
        };
        for (const delta of [0, 2]) {
            advance(frameAtEdge + delta);
            const above = upper.arc.mock.calls.find(circle => circle[2] === radius);
            const below = lower.arc.mock.calls.find(circle => circle[2] === radius);
            expect(above[0]).toBeCloseTo(x + (frameAtEdge + delta) * wind);
            expect(below[0]).toBe(above[0]);
            expect(above[1]).toBeCloseTo(height - 1 + delta * speed);
            expect(below[1]).toBeCloseTo(above[1] - height);
        }
        advance(frameAtEdge + 6);
        expect(upper.arc.mock.calls.some(circle => circle[2] === radius)).toBe(false);
        expect(lower.arc.mock.calls.find(circle => circle[2] === radius)[1]).toBeCloseTo(6 * speed - 1);
        first.unmount();
        expect(cancelAnimationFrame).not.toHaveBeenCalled();
        advance(frameAtEdge + 7);
        expect(lower.arc.mock.calls.find(circle => circle[2] === radius)[1]).toBeCloseTo(7 * speed - 1);
        second.unmount();
        expect(cancelAnimationFrame).toHaveBeenCalledTimes(1);
    });

    it('화면 근처에만 눈을 그리고 탭을 숨기거나 동작 줄이기를 켜면 멈춰요', async () => {
        const path = window.location.href;
        const { resize } = setup(390);
        const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
        const nearby = [];
        let motion;
        vi.stubGlobal('matchMedia', () => ({
            matches: false, addEventListener: (_, callback) => { motion = callback; }, removeEventListener: vi.fn(),
        }));
        vi.stubGlobal('IntersectionObserver', class {
            constructor(callback) { nearby.push(value => callback([{ isIntersecting: value }])); }
            observe() {}
            disconnect() {}
        });
        try {
            window.history.replaceState(null, '', '/?season-preview=snowfall');
            const preview = render(<SeasonalPreview />);
            const host = preview.container.querySelector('[data-season-preview="snowfall"]');
            host.getBoundingClientRect = () => ({ height: 2200 });
            host.firstElementChild.getBoundingClientRect = () => ({ height: 780 });
            act(resize);
            expect(host.children).toHaveLength(3);
            expect(host.querySelector('canvas')).toBeNull();
            act(() => { nearby[0](true); nearby[1](true); });
            await waitFor(() => expect(host.querySelectorAll('canvas')).toHaveLength(2));
            expect(requestAnimationFrame).toHaveBeenCalledTimes(1);
            const middle = host.children[1].firstElementChild;
            act(() => { nearby[0](false); nearby[2](true); });
            expect(host.children[1].firstElementChild).toBe(middle);
            expect(host.children[0].querySelector('canvas')).toBeNull();
            expect(host.children[2].querySelector('canvas')).toBeInTheDocument();
            hidden.mockReturnValue(true);
            act(() => { document.dispatchEvent(new Event('visibilitychange')); });
            expect(host.childElementCount).toBe(0);
            expect(cancelAnimationFrame).toHaveBeenCalledTimes(1);
            hidden.mockReturnValue(false);
            act(() => { document.dispatchEvent(new Event('visibilitychange')); });
            act(() => { nearby.at(-1)(true); });
            expect(host.querySelectorAll('canvas')).toHaveLength(1);
            act(() => { motion({ matches: true }); });
            expect(host.childElementCount).toBe(0);
            expect(cancelAnimationFrame).toHaveBeenCalledTimes(2);
            preview.unmount();
        } finally {
            window.history.replaceState(null, '', path);
        }
    });
});
