import { useSyncExternalStore } from 'react';

export const CHAT_COLOR_OPTIONS = [
    { value: 'blue', label: '블루', background: '#2563eb', foreground: '#fff' },
    { value: 'violet', label: '바이올렛', background: '#7048e8', foreground: '#fff' },
    { value: 'teal', label: '틸', background: '#087f5b', foreground: '#fff' },
    { value: 'rose', label: '로즈', background: '#c2255c', foreground: '#fff' },
    { value: 'neutral', label: '그레이', background: '#333d4b', foreground: '#fff' },
] as const;
const tint = (color: string) => `color-mix(in srgb, var(--c-bg-paper, #fff) 90%, ${color})`;
export const CHAT_BACKGROUND_OPTIONS = [
    { value: 'default', label: '기본', background: 'var(--c-bg-paper, #fff)' },
    { value: 'sky', label: '하늘색', background: tint('#3182f6') },
    { value: 'mint', label: '민트', background: tint('#12b886') },
    { value: 'lavender', label: '라벤더', background: tint('#845ef7') },
    { value: 'gray', label: '회색', background: tint('var(--c-text-primary)') },
] as const;
export const CHAT_FONT_OPTIONS = [
    { value: 'default', label: '기본' },
    { value: 'large', label: '크게' },
    { value: 'largest', label: '아주 크게' },
] as const satisfies { value: string; label: string }[];

// 대화 원문과 무관한 기기 설정은 허용한 선택값만 읽어요.
function createPreference<T extends string>(key: string, options: readonly { value: T }[]) {
    const fallback = options[0].value;
    const normalize = (value: string | null) => options.some(option => option.value === value) ? value as T : fallback;
    const read = () => {
        try { return normalize(localStorage.getItem(key)); }
        catch { return fallback; }
    };
    let current = read();
    const listeners = new Set<() => void>();
    const subscribe = (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener); };
    const emit = () => listeners.forEach(listener => listener());
    const set = (value: T) => {
        current = normalize(value);
        try { localStorage.setItem(key, current); } catch { /* 저장 불가 기기에서는 메모리에 유지해요. */ }
        emit();
    };
    if (typeof window !== 'undefined') window.addEventListener('storage', event => {
        if (event.key !== key && event.key !== null) return;
        try { if (event.storageArea !== localStorage) return; }
        catch { return; }
        current = read();
        emit();
    });
    return { subscribe, get: () => current, initial: () => fallback, set };
}

const bubble = createPreference('reserve:chat-color', CHAT_COLOR_OPTIONS);
const backdrop = createPreference('reserve:chat-background', CHAT_BACKGROUND_OPTIONS);
const font = createPreference('reserve:chat-font', CHAT_FONT_OPTIONS);
const on = { value: 'on' } as const;
const off = { value: 'off' } as const;
const flags = {
    preview: createPreference('reserve:chat-preview', [on, off]),
    progress: createPreference('reserve:chat-ai-progress', [on, off]),
    sound: createPreference('reserve:chat-sound', [on, off]),
    quiet: createPreference('reserve:chat-quiet', [off, on]),
};

export function useChatFlag(name: keyof typeof flags): [boolean, (enabled: boolean) => void] {
    const flag = flags[name];
    const value = useSyncExternalStore(flag.subscribe, flag.get, flag.initial);
    return [value === 'on', enabled => flag.set(enabled ? 'on' : 'off')];
}

export function chatNotificationOptions() {
    return { quiet: flags.quiet.get() === 'on', silent: flags.sound.get() === 'off' };
}

export function useChatFont() {
    const size = useSyncExternalStore(font.subscribe, font.get, font.initial);
    return { size, setSize: font.set };
}

export default function useChatPreferences() {
    const color = useSyncExternalStore(bubble.subscribe, bubble.get, bubble.initial);
    return { color, setColor: bubble.set, palette: CHAT_COLOR_OPTIONS.find(option => option.value === color)! };
}

export function useChatBackground() {
    const background = useSyncExternalStore(backdrop.subscribe, backdrop.get, backdrop.initial);
    const selected = CHAT_BACKGROUND_OPTIONS.find(option => option.value === background)!;
    return { background, setBackground: backdrop.set,
        backgroundStyle: background === 'default' ? undefined : { backgroundColor: selected.background } };
}
