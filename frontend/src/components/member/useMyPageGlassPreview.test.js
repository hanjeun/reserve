import { readFileSync } from 'node:fs';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { liquidGlassPreview } from '../../../scripts/liquid-glass-preview.mjs';
import { waitForGlassProgram } from '../common/glassProgram';
import useMyPageGlassPreview from './useMyPageGlassPreview';

const loadSwitch = vi.hoisted(() => vi.fn());
vi.mock('../../hooks/useTheme', () => ({ default: () => ({ surface: 'glass' }) }));
vi.mock('./myPageGlassControls', () => ({
    loadMyPageGlassControls: async () => ({ Select: 'select', loadSwitch }),
}));

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    loadSwitch.mockReset();
});

it('공통 화면과 마이페이지가 엔진 준비를 공유하고 WebGL2가 없으면 CSS를 유지해요', async () => {
    const { getGlassEngine } = await import('../../vendor/liquid-glass/v3.1/engine');
    const context = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const shared = getGlassEngine(true);
    expect(getGlassEngine(true)).toBe(shared);
    expect(getGlassEngine()).toBeNull();
    await expect(shared).resolves.toBeNull();
    await expect(getGlassEngine(true)).resolves.toBeNull();
    expect(context).toHaveBeenCalledExactlyOnceWith('webgl2', expect.any(Object));
});

it('선택 도중 렌더러가 준비돼도 열린 필드와 키보드 초점을 그대로 유지해요', async () => {
    vi.stubGlobal('CSSScopeRule', class {});
    const idle = vi.fn();
    const cancel = vi.fn();
    vi.stubGlobal('requestIdleCallback', idle);
    vi.stubGlobal('cancelIdleCallback', cancel);
    const input = document.body.appendChild(document.createElement('input'));
    input.setAttribute('role', 'combobox');
    const { result, unmount } = renderHook(() => useMyPageGlassPreview());
    try {
        input.focus();
        const listen = vi.spyOn(input, 'addEventListener');
        idle.mock.calls[0][0]();
        await waitFor(() => expect(listen).toHaveBeenCalledWith('blur', expect.any(Function), expect.any(Object)));
        expect(input).toHaveFocus();
        expect(result.current).toBeNull();
        await act(async () => input.blur());
        expect(result.current.Select).toBe('select');
        unmount();
        expect(cancel).toHaveBeenCalled();
        idle.mock.calls[1][0]();
        expect(loadSwitch).not.toHaveBeenCalled();
    } finally {
        input.remove();
    }
});

it('두 렌더러 모두 링크 상태를 동기로 읽기 전에 셰이더 완료를 기다려요', () => {
    const plugin = liquidGlassPreview();
    for (const name of ['engine.ts', 'controls/glass/runtime.ts']) {
        const file = 'src/vendor/liquid-glass/v3.1/' + name;
        const source = plugin.transform(readFileSync(file, 'utf8'), '/' + file);
        const wait = source.indexOf('await waitForGlassProgram(gl, program)');
        expect(wait).toBeGreaterThan(source.indexOf('gl.linkProgram(program)'));
        expect(wait).toBeLessThan(source.indexOf('gl.getProgramParameter(program, gl.LINK_STATUS)'));
    }
});

it('지원 환경에서 다음 프레임까지 기다리고 미지원·컨텍스트 손실 때 반복하지 않아요', async () => {
    const raf = vi.fn();
    vi.stubGlobal('requestAnimationFrame', raf);
    const gl = {
        getExtension: () => ({ COMPLETION_STATUS_KHR: 7 }),
        getProgramParameter: vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true),
        isContextLost: () => false,
    };
    const ready = waitForGlassProgram(gl, 'program');
    expect(gl.getProgramParameter).toHaveBeenCalledExactlyOnceWith('program', 7);
    raf.mock.calls[0][0]();
    await ready;
    await waitForGlassProgram({ getExtension: () => null }, 'program');
    await expect(waitForGlassProgram({ ...gl, isContextLost: () => true }, 'program')).rejects.toThrow();
    expect(raf).toHaveBeenCalledOnce();
});

it('셀렉트부터 준비하고 초점이 있는 스위치는 조작이 끝난 뒤에 교체해요', async () => {
    const idle = vi.fn();
    vi.stubGlobal('CSSScopeRule', class {});
    vi.stubGlobal('requestIdleCallback', idle);
    vi.stubGlobal('cancelIdleCallback', vi.fn());
    const { result } = renderHook(() => useMyPageGlassPreview());
    idle.mock.calls[0][0]();
    await waitFor(() => expect(result.current?.Select).toBe('select'));
    expect(loadSwitch).not.toHaveBeenCalled();
    const toggle = document.body.appendChild(document.createElement('button'));
    toggle.setAttribute('role', 'switch');
    try {
        toggle.focus();
        loadSwitch.mockResolvedValueOnce({ Switch: 'switch', loadSwitch: null });
        await act(async () => idle.mock.calls[1][0]());
        expect(loadSwitch).toHaveBeenCalledOnce();
        expect(result.current.Switch).toBeUndefined();
        await act(async () => toggle.blur());
        expect(result.current.Switch).toBe('switch');
    } finally {
        toggle.remove();
    }
});
