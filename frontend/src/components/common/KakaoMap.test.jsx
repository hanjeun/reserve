import { fireEvent } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createStoreOverlayContent } from './kakaoMapOverlay';

describe('KakaoMap store overlay security boundary', () => {
    it('places the arrow tip at the bottom anchor without a font-dependent offset', () => {
        const content = createStoreOverlayContent('합성 가게', vi.fn());
        const arrow = content.querySelector('[aria-hidden="true"]');
        expect(content.style.display).toBe('flex');
        expect(content.style.top).toBe('-6px');
        expect(arrow.style.bottom).toBe('-7px');
        expect(arrow.style.left).toBe('50%');
    });

    it('keeps store and address input out of HTML event-handler strings', () => {
        const storeName = `가게 <img src=x onerror=alert('name')>`;
        const restore = vi.fn();

        const content = createStoreOverlayContent(storeName, restore);

        expect(content).toBeInstanceOf(HTMLButtonElement);
        expect(content.textContent).toBe(storeName);
        expect(content).toHaveAttribute('type', 'button');
        expect(content).not.toHaveAttribute('href');
        fireEvent.click(content);
        expect(restore).toHaveBeenCalledTimes(1);
        expect(content.querySelector('[onclick], [onerror], script')).toBeNull();
        expect(content.outerHTML).not.toContain('onclick=');
    });
});
