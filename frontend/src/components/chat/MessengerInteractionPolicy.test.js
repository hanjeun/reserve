import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cwd } from 'node:process';
import postcss from 'postcss';
import { describe, expect, it } from 'vitest';

const css = postcss.parse(readFileSync(resolve(cwd(), 'src/styles/global/feature-surfaces.css'), 'utf8'));
const iconCss = postcss.parse(readFileSync(resolve(cwd(), 'src/styles/global/icons.css'), 'utf8'));
const iconTokens = postcss.parse(readFileSync(resolve(cwd(), 'src/styles/tokens/icon-controls.css'), 'utf8'));
const previewCss = postcss.parse(readFileSync(resolve(cwd(), 'src/styles/global/interactions.css'), 'utf8'));

function declarations(selector, media = null, source = css) {
    const result = {};
    source.walkRules(rule => {
        if (!rule.selectors.some(value => typeof selector === 'function' ? selector(value) : value === selector)) return;
        const parentMedia = rule.parent.type === 'atrule' ? rule.parent.params : null;
        if (parentMedia !== media) return;
        rule.walkDecls(declaration => { result[declaration.prop] = declaration.value; });
    });
    return result;
}
const iconDeclarations = (control, suffix, media = null) => declarations(selector =>
    selector.startsWith(':is(') && selector.includes(control) && selector.endsWith(suffix), media, iconCss);
const iconPress = "):active:not(:disabled):not([aria-disabled='true'])";
const iconHover = "):hover:not(:disabled):not([aria-disabled='true'])::before";

describe('messenger interaction roles', () => {
    it('shares enlarge hints without painting a rectangular background over transparent chat photos', () => {
        expect(declarations('.reserve-photo-preview-trigger .ant-image-cover', null, previewCss)['pointer-events']).toBe('none');
        expect(declarations('.reserve-chat-photo').background).toBe('transparent');
        expect(declarations('.reserve-chat-photo:hover .reserve-chat-photo-image', '(hover: hover) and (pointer: fine)').filter).toBe('brightness(0.9)');
        expect(declarations('.reserve-photo-preview-trigger:not(:focus-visible) .ant-image-cover',
            '(hover: none), (pointer: coarse)', previewCss).opacity).toBe('0');
        expect(declarations('.reserve-photo-preview-trigger .ant-image-cover',
            '(prefers-reduced-motion: reduce)', previewCss).transition).toBe('none');
    });

    it('keeps unread badges red and overlays message actions without reserving an extra column', () => {
        for (const scope of ['.reserve-messenger', '.reserve-messenger-launcher-wrap']) {
            expect(declarations(scope)['--reserve-messenger-unread-bg'])
                .toBe('var(--c-error-solid, #c93643)');
        }
        for (const selector of ['.reserve-messenger-unread', '.reserve-messenger-footer-badge']) {
            expect(declarations(selector).background).toBe('var(--reserve-messenger-unread-bg)');
        }
        expect(declarations('.reserve-chat-message-meta > .reserve-chat-message-actions').position).toBe('absolute');
        expect(declarations('.reserve-chat-message-meta > .reserve-chat-message-time').position).toBe('absolute');
        const hoverMedia = '(hover: hover) and (pointer: fine)';
        for (const scope of ['.reserve-chat-message-row', '.reserve-chat-attachment-line']) {
            expect(declarations(`${scope}:is(:hover, :focus-within) > .reserve-chat-message-meta`, hoverMedia)).toMatchObject({
                '--reserve-chat-menu-opacity': '1', '--reserve-chat-time-visibility': 'hidden',
            });
        }
        expect(declarations('.reserve-chat-message-meta > .reserve-chat-message-time', hoverMedia).visibility)
            .toBe('var(--reserve-chat-time-visibility, visible)');
    });

    it('aligns sent and pending attachment metadata with the lower edge', () => {
        const hoverMedia = '(hover: hover) and (pointer: fine)';
        expect(declarations('.reserve-chat-attachment-line')['align-items']).toBe('flex-end');
        expect(declarations(':is(.reserve-chat-message-row, .reserve-chat-attachment-line) > .reserve-chat-message-time')['margin-bottom']).toBe('2px');
        expect(declarations('.reserve-chat-attachment-line > .reserve-chat-message-time')['align-self']).toBeUndefined();
        expect(declarations('.reserve-chat-message-meta > .reserve-chat-message-time').bottom).toBe('2px');
        expect(declarations('.reserve-chat-attachment-line > .reserve-chat-message-meta > .reserve-chat-message-time', hoverMedia)).toEqual({});
    });
    it('spans the stable footer row during both conversation transitions', () => {
        expect(declarations('.reserve-messenger-footer')['grid-row']).toBe('2');
        for (const selector of ['.reserve-messenger--panel > .reserve-messenger-thread',
            '.reserve-messenger.is-opening-thread > .reserve-messenger-thread',
            '.reserve-messenger.is-returning-to-list > .reserve-messenger-thread']) {
            expect(declarations(selector)['grid-area']).toBe('1 / 1 / -1 / 2');
        }
        expect(declarations('.reserve-chat-attachment-preview:hover::after', '(hover: hover) and (pointer: fine)').opacity).toBe('0.2');
    });

    it('keeps avatar hover feedback and offers zoom only on interactive store photos', () => {
        const avatar = '.reserve-messenger-thread-heading .reserve-messenger-thread-avatar';
        const photo = '.reserve-messenger-store-photo';
        expect(declarations(`${avatar}:not(.reserve-messenger-avatar--store):hover::after`).opacity).toBe('0.16');
        expect(declarations(`${avatar}:hover::after`).opacity).toBeUndefined();
        expect(declarations(`${photo}:is(:hover, :focus-visible) .reserve-messenger-thread-avatar::after`).opacity).toBe('0.16');
        expect(declarations(photo).cursor).toBe('zoom-in');
        expect(declarations(`${photo}::before`)).toMatchObject({ width: '44px', height: '44px' });
    });
    it('opens threads with the same smooth duration and easing as returning to the list', () => {
        const entering = declarations('.reserve-messenger.is-opening-thread > .reserve-messenger-thread').animation;
        const leaving = declarations('.reserve-messenger.is-returning-to-list > .reserve-messenger-thread').animation;
        expect(entering).toBe(leaving.replace('reserve-messenger-thread-back-out', 'reserve-messenger-thread-in'));
        expect(entering).not.toContain('reverse');
        const listOut = css.nodes.find(node => node.type === 'atrule' && node.params === 'reserve-messenger-list-out');
        expect(listOut.nodes.find(node => node.selector === 'to').nodes.find(node => node.prop === 'opacity').value).toBe('0');
        expect(entering).toContain('0.26s cubic-bezier(0.4, 0, 0.2, 1)');
        expect(declarations('.reserve-messenger.is-opening-thread > .reserve-messenger-thread', '(prefers-reduced-motion: reduce)')['animation-duration'])
            .toBe('0.01ms');
    });

    it('uses neutral hover and press feedback without shrinking navigation controls', () => {
        const hoverMedia = '(hover: hover) and (pointer: fine)';
        expect(declarations('.reserve-chat-close:hover')).toEqual({});
        expect(declarations('.reserve-chat-close:hover', hoverMedia)).toMatchObject({
            background: 'transparent', color: 'var(--c-text-secondary, #4e5968)',
        });
        expect(declarations('.reserve-messenger-mobile-back:hover')).toEqual({});
        expect(declarations('.reserve-messenger-mobile-back:hover', hoverMedia).background).toBe('transparent');
        expect(declarations(".reserve-messenger-list-refresh:hover:not([aria-disabled='true'])")).toEqual({});
        expect(declarations(".reserve-messenger-list-refresh:hover:not([aria-disabled='true'])", hoverMedia).background)
            .toBe('transparent');
        expect(declarations('.reserve-messenger-footer-tab:hover').background).toBe('transparent');
        expect(declarations('.reserve-messenger-support-question:hover:not(:disabled)')).toMatchObject({
            color: 'var(--c-text-primary, #191f28)', 'border-color': 'var(--c-gray-400, #b5b8bd)',
        });
        for (const selector of [
            '.reserve-chat-close:active',
            '.reserve-messenger-mobile-back:active',
            ".reserve-messenger-list-refresh:active:not([aria-disabled='true'])",
        ]) {
            expect(declarations(selector)).not.toHaveProperty('transform');
        }
        for (const control of ['.reserve-chat-close', '.reserve-messenger-mobile-back', '.reserve-messenger-list-refresh']) {
            expect(iconDeclarations(control, iconPress)['--reserve-icon-current-scale']).toBe('var(--reserve-icon-active-scale)');
            expect(iconDeclarations(control, iconHover, hoverMedia).opacity).toBe('1');
        }
        expect(declarations('.reserve-messenger-footer-tab:active').opacity).toBe('0.7');
    });

    it('shows the same round surface for send and attachment only during interaction', () => {
        const tool = declarations('.reserve-chat-composer--compact .reserve-chat-tool', null, iconCss);
        const send = declarations('.reserve-chat-composer--compact .reserve-chat-send:not([data-action], [aria-busy="true"])', null, iconCss);
        expect(send).toEqual(tool);
        expect(send).toMatchObject({ '--reserve-icon-persistent-surface-opacity': '0', '--reserve-icon-surface-radius': '50%' });
        expect(iconDeclarations('.reserve-chat-send', iconHover, '(hover: hover) and (pointer: fine)').opacity).toBe('1');
        expect(iconDeclarations('.reserve-chat-send', "):focus-visible:not(:disabled):not([aria-disabled='true'])::before").opacity).toBe('1');
        expect(declarations('.reserve-chat-send:is([data-action], [aria-busy="true"])', null, iconCss)['--reserve-icon-persistent-surface-opacity']).toBe('1');
    });

    it('keeps CTA press feedback and keyboard focus while removing blue mouse focus outlines', () => {
        expect(declarations('.reserve-messenger-primary-action:active').transform).toBe('scale(0.98)');
        expect(declarations('.reserve-chat-send:active:not(:disabled)')).not.toHaveProperty('transform');
        expect(iconDeclarations('.reserve-chat-send', iconPress)['--reserve-icon-current-scale']).toBe('var(--reserve-icon-active-scale)');
        expect(iconDeclarations('.reserve-chat-send', ' .anticon').scale).toBe('var(--reserve-icon-current-scale)');
        expect(declarations(':root', null, iconTokens)['--reserve-icon-active-scale']).toBe('0.96');
        expect(declarations('.reserve-messenger .reserve-btn:active:not(:disabled)')).toEqual({});
        expect(declarations('.reserve-chat-composer:focus-within')).toMatchObject({
            'border-color': 'var(--c-gray-500, #8b95a1)', 'box-shadow': 'none',
        });
        for (const selector of [
            '.reserve-chat-close:focus-visible',
            '.reserve-messenger-mobile-back:focus-visible',
            '.reserve-chat-send:focus-visible',
        ]) {
            expect(declarations(selector).outline).toBe('var(--reserve-focus-ring)');
        }
        expect(declarations('.reserve-messenger-primary-action:focus-visible').outline)
            .toBe('var(--reserve-focus-ring)');
    });

    it('stops press motion in reduced-motion mode', () => {
        const reduced = '(prefers-reduced-motion: reduce)';
        expect(declarations('.reserve-messenger-primary-action:active', reduced).transform).toBe('none');
        expect(declarations('.reserve-chat-send:active:not(:disabled)', reduced).transform).toBe('none');
        expect(declarations('.reserve-messenger-primary-action', reduced).transition).toBe('none');
        // 기본 회전은 공통 RefreshButton과 같은 Ant Design SyncOutlined spin을 사용한다.
        expect(declarations('.reserve-messenger-list-refresh.is-refreshing .anticon')).not.toHaveProperty('animation');
        expect(declarations('.reserve-messenger-list-refresh.is-refreshing .anticon', reduced).animation)
            .toBe('none');
        expect(declarations(':root', reduced, iconTokens)).toMatchObject({
            '--reserve-icon-active-scale': '1', '--reserve-icon-press-transition': 'none',
        });
    });
});
