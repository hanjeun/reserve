import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import Bone from './Bone';
import postcss from 'postcss';
import css from '../../styles/global/components-and-forms.css?raw';
import { Bone as LegacyBone } from './Skeletons';

describe('lightweight skeleton primitive compatibility', () => {
    it('preserves the public named export and default block styles', () => {
        expect(LegacyBone).toBe(Bone);
        const { container } = render(<Bone />);
        expect(container.firstChild).toHaveClass('reserve-skeleton-block');
        expect(container.firstChild).toHaveStyle({ width: '100%', height: '14px', flexShrink: '0', borderRadius: '6px' });
    });
    it('keeps explicit dimensions and caller style precedence', () => {
        const { container } = render(<Bone width={72} height={72} borderRadius={14} style={{ height: 56 }} />);
        expect(container.firstChild).toHaveStyle({ width: '72px', height: '56px', borderRadius: '14px' });
        expect(container.querySelector('button,input,a')).toBeNull();
    });
});

it('인증과 지역 선택을 포함해 보이는 골격이 같은 강조선을 사용하고 모션 줄이기를 따라요', () => {
    const sheet = postcss.parse(css);
    const animated = [];
    const backgrounds = [];
    sheet.walkRules(rule => {
        if (!rule.selector.includes('.reserve-skeleton-block')) return;
        rule.walkDecls(decl => {
            if (decl.prop === 'animation' && decl.value.includes('reserve-shimmer')) animated.push(rule);
            if (decl.prop === 'background-image') backgrounds.push(decl);
        });
    });
    expect(animated.map(rule => rule.selector)).toEqual([
        ':root:has(.reserve-skeleton-block:not([hidden], [hidden] *, [data-skeleton-offscreen]))',
    ]);
    expect(animated[0].parent.params).toBe('(prefers-reduced-motion: no-preference)');
    expect(backgrounds).toHaveLength(1);
    expect(backgrounds[0].value).toContain('linear-gradient(110deg');
    expect(backgrounds[0].parent.parent).toBe(animated[0].parent);
    const block = Object.fromEntries(backgrounds[0].parent.nodes.map(node => [node.prop, node.value]));
    expect(block['background-size']).toBe('100% 100%');
    expect(block['background-attachment']).toBe('fixed');
    expect(block['background-position']).toBeUndefined();
    expect(block['background-image']).toContain('transparent calc(var(--reserve-skeleton-position) - 30%)');
    expect(block['background-image']).toContain('transparent calc(var(--reserve-skeleton-position) + 30%)');
});
