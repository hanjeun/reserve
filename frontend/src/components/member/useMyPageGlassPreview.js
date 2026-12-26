import { useEffect, useState, useSyncExternalStore } from 'react';
import useTheme from '../../hooks/useTheme';

const plainSurfacePreference = '(prefers-reduced-motion: reduce), (prefers-reduced-transparency: reduce), (forced-colors: active)';

function observePreference(change) {
    const media = window.matchMedia?.(plainSurfacePreference);
    media?.addEventListener('change', change);
    return () => media?.removeEventListener('change', change);
}

const prefersPlainSurface = () => window.matchMedia?.(plainSurfacePreference)?.matches ?? false;

function useLocalPreview(load) {
    const { surface } = useTheme();
    const plain = useSyncExternalStore(observePreference, prefersPlainSurface, () => true);
    const enabled = surface === 'glass' && !plain && typeof window.CSSScopeRule === 'function';
    const [controls, setControls] = useState(null);

    useEffect(() => {
        if (!enabled || (controls && !controls.loadSwitch)) return undefined;
        const controller = new AbortController();
        const { signal } = controller;
        const apply = preview => {
            if (signal.aborted || !preview) return;
            // 준비 중인 선택기나 스위치가 키보드 초점을 가져갔다면 조작이 끝난 뒤 교체한다.
            const field = document.activeElement;
            if (field?.closest(controls ? '[role="switch"]' : '.ant-select, [role="combobox"]')) {
                field.addEventListener('blur', () => queueMicrotask(() => apply(preview)), { once: true, signal });
                return;
            }
            setControls({ ...controls, ...preview });
        };
        // 첫 화면은 CSS로 표시하고 스위치 전용 렌더러는 공통 선택기가 준비된 뒤에만 시작한다.
        const start = () => {
            if (signal.aborted) return;
            void (controls?.loadSwitch ?? load)(signal).then(apply).catch(() => { /* 기존 컨트롤을 유지한다. */ });
        };
        const idle = typeof window.requestIdleCallback === 'function';
        const task = idle ? window.requestIdleCallback(start, { timeout: 500 }) : window.setTimeout(start, 32);
        return () => {
            controller.abort();
            if (idle) window.cancelIdleCallback(task);
            else window.clearTimeout(task);
        };
    }, [enabled, controls, load]);

    return enabled ? controls : null;
}

// 목록은 선택 렌즈와 팝업만 공유하고 설정 전용 입력·스위치 엔진은 마이페이지에서 불러온다.
const shared = signal => import('../common/sharedGlassControls').then(module => !signal.aborted && module.sharedGlassControls());
const account = signal => import('./myPageGlassControls').then(module => !signal.aborted && module.loadMyPageGlassControls());
const noPreview = () => null;
export const useSharedGlassPreview = import.meta.env.VITE_RESERVE_GLASS_PREVIEW
    ? function useSharedGlassPreview() { return useLocalPreview(shared); } : noPreview;
export default import.meta.env.VITE_RESERVE_GLASS_PREVIEW
    ? function useMyPageGlassPreview() { return useLocalPreview(account); } : noPreview;
