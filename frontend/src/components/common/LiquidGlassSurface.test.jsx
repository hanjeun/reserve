import { readFileSync } from 'node:fs';
import { fireEvent, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { liquidGlassPreview } from '../../../scripts/liquid-glass-preview.mjs';
import { collectRelights } from '../../vendor/liquid-glass/previewLighting';
import LiquidGlassSurface from './LiquidGlassSurface';

const engine = vi.hoisted(() => ({ add: vi.fn(), remove: vi.fn(), wake: vi.fn() }));
vi.mock('../../vendor/liquid-glass/v3.1/engine', () => ({
    getGlassEngine: () => engine, rgbCss: () => 'white', SPRINGS: {}, DESIGN_HEIGHT: 48,
    stepSpring: (spring, target) => { spring.x = target; return false; },
}));
vi.mock('../../vendor/liquid-glass/v3.1/glass-layer', () => ({ GlassLayer: () => null }));
afterEach(() => vi.restoreAllMocks());

it('registers the overlay only while active and releases it on blur or unmount', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ roundRect: vi.fn() });
    const { getByText, unmount } = render(<MemoryRouter>
        <LiquidGlassSurface dark={false} />
        <button className="reserve-messenger-launcher">버튼</button>
        <button className="reserve-messenger-launcher" disabled>비활성</button>
        <button className="reserve-btn--outline">일반 버튼</button>
        <button className="reserve-btn--primary">저장</button>
    </MemoryRouter>);
    const mouse = { pointerType: 'mouse', pointerId: 1, isPrimary: true, button: 0 };
    fireEvent.pointerOver(getByText('비활성'), mouse);
    fireEvent.pointerOver(getByText('일반 버튼'), mouse);
    fireEvent.pointerDown(getByText('저장'), mouse);
    fireEvent.pointerDown(document.body, mouse);
    expect(engine.add).not.toHaveBeenCalled();
    expect(engine.wake).not.toHaveBeenCalled();
    fireEvent.pointerOver(getByText('버튼'), mouse);
    expect(engine.add).toHaveBeenCalledOnce();
    const view = engine.add.mock.calls[0][0];
    vi.spyOn(getByText('버튼'), 'getBoundingClientRect').mockReturnValue({ x: 0, y: 0, width: 80, height: 40, top: 0, bottom: 40 });
    const back = { canvas: { width: 96, height: 56 }, createLinearGradient: () => ({ addColorStop: vi.fn() }), fillRect: vi.fn() };
    view.step(1 / 60, false);
    expect(view.lens().refraction.paint(back)).toBe(true);
    expect(view.canvas.style.opacity).toBe('0.5');
    fireEvent.pointerDown(getByText('버튼'), mouse);
    view.step(1 / 60, false);
    expect(view.lens().refraction.paint(back)).toBe(false);
    expect(Number(view.canvas.style.opacity)).toBeCloseTo(0.68);
    back.canvas.width *= 2;
    expect(view.lens().refraction.paint(back)).toBe(true);
    expect(back.fillRect).toHaveBeenCalledTimes(2);
    fireEvent.blur(window);
    expect(engine.remove).not.toHaveBeenCalled();
    view.step(1 / 60, false);
    expect(engine.remove).toHaveBeenCalledWith(view);
    fireEvent.pointerOver(getByText('버튼'), mouse);
    expect(engine.add).toHaveBeenCalledTimes(2);
    view.step(1 / 60, false);
    expect(view.lens().refraction.paint(back)).toBe(true);
    unmount();
    expect(engine.remove).toHaveBeenCalledTimes(2);
});

it('uses the inner filter face once and skips disabled filters', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ roundRect: vi.fn() });
    const { getByText, unmount } = render(<MemoryRouter>
        <LiquidGlassSurface />
        <button type="button" disabled><span className="reserve-filter-menu-surface">비활성</span></button>
        <button type="button"><span className="reserve-filter-menu-surface"><span>상태</span></span></button>
    </MemoryRouter>);
    const mouse = { pointerType: 'mouse', pointerId: 1, isPrimary: true, button: 0 };
    const count = engine.add.mock.calls.length;
    fireEvent.pointerOver(getByText('비활성'), mouse);
    expect(engine.add).toHaveBeenCalledTimes(count);
    fireEvent.pointerOver(getByText('상태'), mouse);
    fireEvent.pointerDown(getByText('상태'), mouse);
    expect(engine.add).toHaveBeenCalledTimes(count + 1);
    unmount();
});

function surface(className = '') {
    const host = document.createElement('span');
    host.className = className;
    host.getBoundingClientRect = vi.fn(() => ({ left: 0, top: 0, width: 40, height: 40 }));
    return host;
}

it('measures only visible interactive hosts once per frame and clears the previous light once', () => {
    const host = surface();
    const pane = surface('reserve-glass-beta-pane');
    const hidden = surface();
    const views = [host, host, pane, hidden].map(parent => ({
        visible: parent !== hidden, canvas: parent.appendChild(document.createElement('canvas')),
    }));
    const [a, b] = views;
    const pointer = { active: true, x: 30, y: 30, mix: 1 };
    const beam = { id: -1 };
    expect([...collectRelights(views, pointer, beam)]).toEqual([a.canvas, b.canvas]);
    expect(host.getBoundingClientRect).toHaveBeenCalledOnce();
    expect(pane.getBoundingClientRect).not.toHaveBeenCalled();
    expect(hidden.getBoundingClientRect).not.toHaveBeenCalled();
    pointer.x = 300;
    expect(collectRelights(views, pointer, beam).size).toBe(2);
    expect(collectRelights(views, pointer, beam).size).toBe(0);
    host.getBoundingClientRect.mockClear();
    pointer.active = false;
    expect(collectRelights(views, pointer, beam).size).toBe(0);
    expect(host.getBoundingClientRect).not.toHaveBeenCalled();
    expect(collectRelights(views, pointer, { id: 4, x: 10, y: 20 }).size).toBe(2);
});

it('matches each preview hook once in the pinned modules and leaves unrelated code alone', () => {
    const plugin = liquidGlassPreview();
    expect(plugin.apply).toBe('serve');
    const transform = name => {
        const file = `src/vendor/liquid-glass/v3.1/${name}`;
        return plugin.transform(readFileSync(file, 'utf8'), `/${file}?v=1`);
    };
    expect(transform('engine.ts')).toContain('collectRelights(views, pointer, beam)');
    expect(transform('glass-layer.tsx')).toContain('if (!view.visible) { page.stale = true; return }');
    expect(transform('dom-snapshot.ts')).toContain('if (!isSameOrigin(src)) return null');
    const select = transform('glass-select.tsx');
    expect(select).toContain("opening: 'grow'");
    expect(select).toContain('options.find(option => option.value === value)?.label');
    expect(transform('glass-popup.tsx')).toContain('r.oldValue !== el.dataset.side');
    expect(plugin.transform('untouched', '/src/engine.ts')).toBeUndefined();
});
