import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import SegmentedControl from '../SegmentedControl';
import SegmentedGrid from '../SegmentedGrid';
import postcss from 'postcss';
import glassCss from '../../../styles/global/liquid-glass.css?raw';
import { GlassPreviewContext } from '../glassPreviewContext';

it('글래스에서 공통 입력·버튼의 크기와 강조색을 유지하고 카드·모달·안쪽 입력은 그대로 둬요', () => {
    const sheet = postcss.parse(glassCss);
    const surfaces = [];
    const controls = new Set();
    sheet.walkRules(rule => {
        expect(rule.selector).not.toMatch(/\.(?:reserve-(?:settings-card|card)\b|ant-modal-container\b|ant-input(?![\w-]))/);
        if (/\.reserve-(?:form-field|btn--primary|btn--secondary)\b/.test(rule.selector)) {
            expect(rule.selector).toContain('html[data-surface="glass"]');
            rule.walkDecls(declaration => {
                expect(declaration.prop).not.toMatch(/^(?:padding|width|height|color|font-size|line-height)/);
                if (rule.selector.includes('.reserve-btn--primary')) expect(declaration.prop).not.toMatch(/^background/);
                if (declaration.prop === 'border-radius' && declaration.value === '999px') {
                    for (const role of ['form-field', 'btn--primary', 'btn--secondary']) {
                        if (rule.selector.includes('.reserve-' + role)) controls.add(role);
                    }
                }
            });
        }
        rule.walkDecls('--reserve-icon-surface-radius', radius => {
            expect(rule.selector).toContain('html[data-surface="glass"]');
            expect(rule.selector).toContain('.reserve-icon-tool');
            expect(rule.selector).toContain('.reserve-header-back');
            expect(radius.value).toBe('50%');
            surfaces.push(rule);
        });
    });
    expect(surfaces).toHaveLength(1);
    expect(controls).toEqual(new Set(['form-field', 'btn--primary', 'btn--secondary']));
});

const options = [
    { value: 'first', label: '첫 항목' },
    { value: 'disabled', label: '비활성 항목', disabled: true },
    { value: 'last', label: '마지막 항목' },
];

function ControlledChoice({ Choice, initialValue = 'first', onChange, ...props }) {
    const [value, setValue] = useState(initialValue);
    return <Choice options={options} value={value} onChange={next => { setValue(next); onChange?.(next); }} {...props} />;
}

it('글래스 렌즈가 준비되거나 저장 중이어도 같은 라디오 버튼에서 확정된 선택만 표시해요', async () => {
    const user = userEvent.setup();
    const change = vi.fn();
    const glass = { ChoiceLens: ({ value }) => <span aria-hidden="true" data-choice-value={value} /> };
    const view = (preview, value, disabled = false) => <GlassPreviewContext.Provider value={preview}>
        <SegmentedControl id="badge" options={options} aria-label="대표 배지" value={value} disabled={disabled} onChange={change} />
    </GlassPreviewContext.Provider>;
    const { rerender } = render(view(null, 'first'));
    const group = screen.getByRole('radiogroup', { name: '대표 배지' });
    const first = screen.getByRole('radio', { name: '첫 항목' });
    const last = screen.getByRole('radio', { name: '마지막 항목' });
    first.focus();
    rerender(view(glass, 'first'));
    expect(first).toHaveFocus();
    expect(group).toHaveAttribute('data-glass-host');
    expect(group).toHaveAttribute('id', 'badge');
    expect(group.querySelector('.reserve-glass-choice-lens')).toBeNull();
    const lens = group.querySelector('[data-choice-value]');
    await user.keyboard('{ArrowRight}');
    expect(change).toHaveBeenCalledExactlyOnceWith('last');
    expect(last).toHaveFocus();
    rerender(view(glass, 'first', true));
    expect(last).toBeDisabled();
    expect(first).toBeChecked();
    expect(first.querySelector('[data-glass-highlight]')).toBeInTheDocument();
    expect(lens).toHaveAttribute('data-choice-value', 'first');
    rerender(view(glass, 'last'));
    expect(last).toBeChecked();
    expect(last.querySelector('[data-glass-highlight]')).toBeInTheDocument();
    expect(group.querySelectorAll('[data-glass-highlight]')).toHaveLength(1);
    expect(lens).toHaveAttribute('data-choice-value', 'last');
    rerender(view(null, 'last'));
    expect(group).not.toHaveAttribute('data-glass-host');
    expect(group.querySelector('[data-glass-highlight]')).toBeNull();
    expect(last).toBeChecked();
});

describe.each([
    { name: '한 줄 선택', Choice: SegmentedControl },
    { name: '그리드 선택', Choice: SegmentedGrid },
])('$name 키보드 조작', ({ Choice }) => {
    it('글래스 선택 면이 버튼의 실제 위치와 크기로 이동하고 동작 줄이기에서는 멈춰요', () => {
        const surface = document.documentElement.dataset.surface;
        const media = { matches: true };
        vi.stubGlobal('matchMedia', () => media);
        document.documentElement.dataset.surface = 'glass';
        try {
            const grid = Choice === SegmentedGrid;
            const controls = grid ? { ChoiceLens: () => <canvas /> } : null;
            render(<GlassPreviewContext.Provider value={controls}>
                <ControlledChoice Choice={Choice} columns={2} />
            </GlassPreviewContext.Provider>);
            const group = screen.getByRole('radiogroup');
            const lens = group.querySelector('.reserve-glass-choice-lens');
            expect(group).not.toHaveAttribute('data-glass-host');
            expect(group).not.toHaveAttribute('data-glass-moving');
            expect(lens).toHaveAttribute('aria-hidden', 'true');
            expect(lens).not.toHaveAttribute('hidden');
            const [first, , last] = screen.getAllByRole('radio');
            const animation = { cancel: vi.fn() };
            lens.animate = vi.fn(() => animation);
            Object.defineProperties(first, { offsetWidth: { value: 80 }, offsetHeight: { value: 44 } });
            Object.defineProperties(last, {
                offsetWidth: { value: 90 }, offsetHeight: { value: 50 },
                offsetLeft: { value: grid ? 0 : 168 }, offsetTop: { value: grid ? 48 : 0 },
            });
            fireEvent.keyDown(first, { key: 'ArrowRight' });
            expect(last).toHaveFocus();
            expect(group).toHaveAttribute('data-glass-moving');
            expect(lens.animate.mock.calls[0][0]).toEqual([
                { transform: 'translate(0px, 0px)', width: '80px', height: '44px' },
                { transform: grid ? 'translate(0px, 48px)' : 'translate(168px, 0px)', width: '90px', height: '50px' },
            ]);
            animation.onfinish();
            expect(group).not.toHaveAttribute('data-glass-moving');
            media.matches = false;
            fireEvent.keyDown(last, { key: 'ArrowLeft' });
            expect(first).toBeChecked();
            expect(lens.animate).toHaveBeenCalledTimes(1);
        } finally {
            vi.unstubAllGlobals();
            if (surface === undefined) delete document.documentElement.dataset.surface;
            else document.documentElement.dataset.surface = surface;
        }
    });

    it('선택한 항목으로 한 번만 진입하고 다음 Tab은 그룹을 벗어나요', async () => {
        const user = userEvent.setup();
        render(<><button>이전 도구</button><ControlledChoice Choice={Choice} initialValue="last" aria-label="목록 분류" /><button>다음 도구</button></>);
        expect(screen.getByRole('radiogroup', { name: '목록 분류' })).toHaveClass('reserve-segmented--filled');
        await user.tab();
        expect(screen.getByRole('button', { name: '이전 도구' })).toHaveFocus();
        await user.tab();
        expect(screen.getByRole('radio', { name: '마지막 항목', checked: true })).toHaveFocus();
        await user.tab();
        expect(screen.getByRole('button', { name: '다음 도구' })).toHaveFocus();
        await user.tab({ shift: true });
        expect(screen.getByRole('radio', { name: '마지막 항목' })).toHaveFocus();
    });

    it('방향키는 비활성 항목을 건너뛰고 양 끝에서 순환해요', async () => {
        const user = userEvent.setup();
        const change = vi.fn();
        render(<ControlledChoice Choice={Choice} onChange={change} />);
        await user.tab();
        for (const [key, name, value] of [
            ['ArrowRight', '마지막 항목', 'last'], ['ArrowDown', '첫 항목', 'first'],
            ['ArrowLeft', '마지막 항목', 'last'], ['ArrowUp', '첫 항목', 'first'],
        ]) {
            await user.keyboard(`{${key}}`);
            expect(screen.getByRole('radio', { name, checked: true })).toHaveFocus();
            expect(change).toHaveBeenLastCalledWith(value);
        }
        expect(screen.getByRole('radio', { name: '비활성 항목' })).toBeDisabled();
        expect(change).toHaveBeenCalledTimes(4);
    });

    it('Home과 End는 처음·마지막 활성 항목을 선택하며 현재 선택을 중복 실행하지 않아요', async () => {
        const user = userEvent.setup();
        const change = vi.fn();
        render(<ControlledChoice Choice={Choice} onChange={change} />);
        await user.tab();
        await user.keyboard('{End}');
        expect(screen.getByRole('radio', { name: '마지막 항목', checked: true })).toHaveFocus();
        await user.keyboard('{End}{Home}');
        expect(screen.getByRole('radio', { name: '첫 항목', checked: true })).toHaveFocus();
        expect(change.mock.calls).toEqual([['last'], ['first']]);
    });

    it('선택이 없거나 선택이 비활성이면 첫 활성 항목에 진입해요', () => {
        const { rerender } = render(<Choice options={options} onChange={vi.fn()} />);
        expect(screen.getByRole('radio', { name: '첫 항목' })).toHaveAttribute('tabindex', '0');
        expect(screen.getAllByRole('radio', { checked: false })).toHaveLength(3);
        rerender(<Choice options={options} value="disabled" onChange={vi.fn()} />);
        expect(screen.getByRole('radio', { name: '첫 항목' })).toHaveAttribute('tabindex', '0');
        expect(screen.getByRole('radio', { name: '비활성 항목' })).toHaveAttribute('tabindex', '-1');
    });

    it('그룹이 비활성이면 Tab과 키보드 변경을 막아요', async () => {
        const user = userEvent.setup();
        const change = vi.fn();
        render(<><Choice options={options} value="first" onChange={change} disabled /><button>다음 도구</button></>);
        await user.tab();
        expect(screen.getByRole('button', { name: '다음 도구' })).toHaveFocus();
        for (const radio of screen.getAllByRole('radio')) {
            expect(radio).toBeDisabled();
            expect(radio).toHaveAttribute('tabindex', '-1');
            fireEvent.keyDown(radio, { key: 'ArrowRight' });
        }
        expect(change).not.toHaveBeenCalled();
    });

    it('외부 선택 변경과 개별 비활성화에 맞춰 Tab 진입점을 갱신해요', () => {
        const change = vi.fn();
        const { rerender } = render(<Choice options={options} value="first" onChange={change} />);
        rerender(<Choice options={options} value="last" onChange={change} />);
        expect(screen.getByRole('radio', { name: '마지막 항목' })).toHaveAttribute('tabindex', '0');
        rerender(<Choice options={options.map(option => ({ ...option, disabled: true }))} value="last" onChange={change} />);
        expect(screen.getAllByRole('radio').every(radio => radio.tabIndex === -1)).toBe(true);
        expect(change).not.toHaveBeenCalled();
    });

    it('그룹 이름과 id를 전달하고 제목 요소로도 이름을 연결해요', () => {
        const { rerender } = render(<Choice id="choice" options={options} onChange={vi.fn()} aria-label="문의 유형" />);
        expect(screen.getByRole('radiogroup', { name: '문의 유형' })).toHaveAttribute('id', 'choice');
        rerender(<><h3 id="choice-title">조회 기간</h3><Choice id="choice" options={options} onChange={vi.fn()} aria-labelledby="choice-title" /></>);
        expect(screen.getByRole('radiogroup', { name: '조회 기간' })).toHaveAttribute('id', 'choice');
    });

    it('수정 키를 동반한 단축키는 선택 변경으로 가로채지 않아요', async () => {
        const user = userEvent.setup();
        const change = vi.fn();
        render(<ControlledChoice Choice={Choice} onChange={change} />);
        await user.tab();
        await user.keyboard('{Control>}{ArrowRight}{/Control}');
        expect(screen.getByRole('radio', { name: '첫 항목', checked: true })).toHaveFocus();
        expect(change).not.toHaveBeenCalled();
    });
});
