import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import useChatPreferences, {
    CHAT_BACKGROUND_OPTIONS, CHAT_COLOR_OPTIONS, useChatBackground, useChatFont, useChatFlag, chatNotificationOptions,
} from '../useChatPreferences';

describe('one chat preference source for settings and bubbles', () => {
    afterEach(() => {
        const background = renderHook(() => useChatBackground());
        act(() => background.result.current.setBackground('default'));
        background.unmount();
        const hook = renderHook(() => useChatPreferences());
        act(() => hook.result.current.setColor('blue'));
        hook.unmount();
    });
    it('keeps backgrounds independent from bubbles and accepts only the shared palette across tabs', () => {
        const picker = renderHook(() => useChatBackground());
        const thread = renderHook(() => useChatBackground());
        const bubble = renderHook(() => useChatPreferences());
        act(() => bubble.result.current.setColor('rose'));
        act(() => picker.result.current.setBackground('mint'));
        expect(thread.result.current.backgroundStyle.backgroundColor).toBe(CHAT_BACKGROUND_OPTIONS.find(o => o.value === 'mint').background);
        expect(localStorage.getItem('reserve:chat-background')).toBe('mint');
        expect(bubble.result.current.color).toBe('rose');
        const change = value => act(() => {
            localStorage.setItem('reserve:chat-background', value);
            window.dispatchEvent(new StorageEvent('storage', { key: 'reserve:chat-background', storageArea: localStorage }));
        });
        change('lavender');
        expect(thread.result.current.background).toBe('lavender');
        change('url(example)');
        expect(thread.result.current.background).toBe('default');
        expect(thread.result.current.backgroundStyle).toBeUndefined();
    });
    it('shares only allowed sizes and keeps device notification choices separate from list privacy', () => {
        const settings = renderHook(() => useChatFont());
        const thread = renderHook(() => useChatFont());
        const sound = renderHook(() => useChatFlag('sound'));
        const quiet = renderHook(() => useChatFlag('quiet'));
        const preview = renderHook(() => useChatFlag('preview'));
        expect(chatNotificationOptions()).toEqual({ quiet: false, silent: false });
        act(() => settings.result.current.setSize('large'));
        expect(thread.result.current.size).toBe('large');
        act(() => settings.result.current.setSize('300px'));
        expect(thread.result.current.size).toBe('default');
        act(() => { sound.result.current[1](false); quiet.result.current[1](true); });
        expect(chatNotificationOptions()).toEqual({ quiet: true, silent: true });
        expect(preview.result.current[0]).toBe(true);
        act(() => { sound.result.current[1](true); quiet.result.current[1](false); });
    });
    it('immediately updates both consumers and validates stored values', () => {
        const first = renderHook(() => useChatPreferences());
        const second = renderHook(() => useChatPreferences());
        act(() => first.result.current.setColor('teal'));
        expect(second.result.current.color).toBe('teal');
        expect(localStorage.getItem('reserve:chat-color')).toBe('teal');
        act(() => second.result.current.setColor('malicious-css'));
        expect(first.result.current.color).toBe('blue');
    });
    it('synchronizes cross-tab storage changes without changing the site accent', () => {
        localStorage.setItem('reserve:accent', 'rose');
        const hook = renderHook(() => useChatPreferences());
        act(() => {
            localStorage.setItem('reserve:chat-color', 'neutral');
            window.dispatchEvent(new StorageEvent('storage', { key: 'reserve:chat-color', storageArea: localStorage }));
        });
        expect(hook.result.current.color).toBe('neutral');
        expect(localStorage.getItem('reserve:accent')).toBe('rose');
    });
    it('keeps all offered bubble colors readable with white text', () => {
        const luminance = color => {
            const channels = color.slice(1).match(/../g).map(hex => Number.parseInt(hex, 16) / 255);
            const linear = channels.map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4);
            return linear[0] * .2126 + linear[1] * .7152 + linear[2] * .0722;
        };
        for (const option of CHAT_COLOR_OPTIONS) expect(1.05 / (luminance(option.background) + .05)).toBeGreaterThanOrEqual(4.5);
    });
});
