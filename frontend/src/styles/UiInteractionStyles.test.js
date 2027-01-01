import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cwd } from 'node:process';
import postcss from 'postcss';
import { describe, expect, it } from 'vitest';
import { radius } from './tokens';

const parse = file => postcss.parse(readFileSync(resolve(cwd(), `src/styles/global/${file}`), 'utf8'));
const declarations = rule => Object.fromEntries(rule.nodes.filter(node => node.type === 'decl').map(node => [node.prop, node.value]));
const findRule = (root, selector, media) => {
    let found;
    root.walkRules(rule => {
        if (rule.selectors.includes(selector)
            && (!media || rule.parent.type === 'atrule' && rule.parent.params === media)) found = rule;
    });
    return found;
};

describe('scoped UI interaction styles', () => {
    it('shares the title and hover colors for booking cards and rows even after visiting the store', () => {
        const links = parse('text-links.css');
        const link = ' a.reserve-booking-store-link.reserve-text-link';
        const shared = suffix => {
            const card = findRule(links, '.reserve-reservation-summary-card' + link + suffix);
            expect(card).toBe(findRule(links, '.reserve-reservation-row' + link + suffix));
            return declarations(card);
        };
        expect(shared('').color).toBe('inherit');
        expect(shared(':hover')).toMatchObject({ color: 'var(--c-text-secondary)', 'text-decoration': 'none' });
        expect(declarations(findRule(parse('store-listing-toolbar.css'), '.reserve-reservation-summary-card-trigger')).color)
            .toBe('var(--c-text-primary)');
    });

    it('sizes the whole WebKit photo preview including its mask and toolbar to the dynamic viewport', () => {
        const root = findRule(parse('interactions.css'), '.ant-image-preview', '(-webkit-touch-callout: none)');
        expect(root.parent.name).toBe('supports');
        expect(declarations(root)['min-height']).toBe('100dvh');
    });

    it('모바일 플랜 시트는 바닥까지 이어지고 버튼이 있는 영역만 하단 안전 여백을 맡아요', () => {
        const css = parse('modal-sheet.css');
        const mobile = selector => declarations(findRule(css, selector, '(max-width: 575px)'));
        const sheet = '.reserve-modal-sheet-root';
        const panel = sheet + ' .ant-modal';
        const inset = 'max(20px, env(safe-area-inset-bottom, 0px))';
        const mask = mobile('.ant-modal-root' + sheet + ' .ant-modal-mask');
        expect(mask).toMatchObject({ top: 'min(0px, var(--reserve-modal-viewport-top, 0px))', bottom: '0', height: 'auto' });
        expect(mask['min-height']).toContain('max(100dvh, calc(var(--reserve-modal-viewport-height');
        expect(mobile('.ant-modal-root' + sheet + ' .ant-modal-wrap')).toMatchObject({
            'align-items': 'flex-end', height: 'var(--reserve-modal-viewport-height, 100dvh)',
        });
        expect(mobile(sheet + ' .ant-modal-wrap > .ant-modal')).toMatchObject({ margin: '0', 'padding-bottom': '0', 'max-width': '100%' });
        expect(mobile(panel + ' .ant-modal-body').padding).toBe('0 20px ' + inset);
        expect(mobile(panel + ' .ant-modal-body:has(+ .ant-modal-footer:not(:empty))')['padding-bottom']).toBe('20px');
        expect(mobile(panel + ' .ant-modal-footer:empty').display).toBe('none');
        expect(mobile(panel + ' .ant-modal-footer').padding).toBe('16px 20px ' + inset);
        expect(mobile('.reserve-plan-modal' + sheet + ' .ant-modal-container > :is(.ant-modal-header, .ant-modal-body, .ant-modal-footer)').background).toBe('transparent');
    });

    it('keeps the original dialog zoom on both transitions only when selected and motion is allowed', () => {
        const css = parse('modal-sheet.css');
        const zoom = name => css.nodes.find(rule => rule.name === 'keyframes' && rule.params === name).nodes.map(declarations);
        const small = { opacity: '0', transform: 'scale(0.2)' };
        const full = { opacity: '1', transform: 'scale(1)' };
        expect(zoom('reserve-modal-scale-in')).toEqual([small, full]);
        expect(zoom('reserve-modal-scale-out')).toEqual([full, small]);

        const scope = 'html[data-modal-motion="scale"] ';
        const selected = selector => findRule(css, scope + selector, '(prefers-reduced-motion: no-preference)');
        const enter = selected(':is(.reserve-modal-fade-appear-active, .reserve-modal-fade-enter-active)');
        const leave = selected('.reserve-modal-fade-leave-active');
        expect(enter.selectors).toContain(scope + '.ant-modal-root .ant-modal:is(.ant-zoom-appear.ant-zoom-appear-active, .ant-zoom-enter.ant-zoom-enter-active)');
        expect(leave.selectors).toContain(scope + '.ant-modal-root .ant-modal.ant-zoom-leave.ant-zoom-leave-active');
        expect(declarations(enter).animation).toBe('reserve-modal-scale-in 300ms cubic-bezier(0.08, 0.82, 0.17, 1) both');
        expect(declarations(leave).animation).toBe('reserve-modal-scale-out 200ms cubic-bezier(0.78, 0.14, 0.15, 0.86) both');
        expect(declarations(findRule(css, '.reserve-modal-fade-enter-active')).animation).toContain('reserve-modal-fade-in');
        expect(declarations(findRule(css, '.reserve-modal-fade-leave-active'))).toMatchObject({
            animation: expect.stringContaining('reserve-modal-fade-out'), 'pointer-events': 'none',
        });
        expect(declarations(findRule(css, '.ant-modal-root', '(prefers-reduced-motion: reduce)'))['--reserve-dialog-duration']).toBe('1ms');
    });

    it('내 계정 메뉴는 화살표를 기준으로 열리고 모션 줄이기를 지켜요', () => {
        const css = parse('feature-surfaces.css');
        const popup = '.reserve-header-account-popup.ant-dropdown';
        const reduced = '(prefers-reduced-motion: reduce)';
        expect(declarations(findRule(css, '.reserve-header ' + popup))['transform-origin']).toBe('var(--arrow-x, right) var(--arrow-y, top)');
        expect(declarations(findRule(css, popup, reduced))['--reserve-dialog-duration']).toBe('1ms');
        expect(declarations(findRule(css, '.reserve-header-account-popup.reserve-modal-fade-leave', reduced)).visibility).toBe('hidden');
    });

    it('keeps text readable during theme switches and menu entry', () => {
        const theme = parse('../theme.css');
        const changes = declarations(theme.nodes.find(rule => rule.selectors?.includes('[data-theme-changing] *')));
        expect(changes.transition).toMatch(/^border-color /);
        expect(declarations(findRule(theme, '[data-theme-changing] *', '(prefers-reduced-motion: reduce)')).transition).toBe('none');
        const select = parse('liquid-glass-select.css');
        const pill = findRule(select, 'html[data-surface="glass"] :is(.ant-select.ant-select-single, .reserve-feed-region-input, .reserve-filter-menu > .reserve-filter-menu-surface)');
        expect(declarations(pill)['border-radius']).toBe('999px');
        const entry = [];
        select.walkAtRules('keyframes', rule => {
            if (rule.params === 'reserve-glass-select-in') rule.walkRules(frame => entry.push(declarations(frame)));
        });
        expect(entry).toHaveLength(2);
        for (const frame of entry) {
            expect(frame.opacity).toBe('1');
            expect(frame.transform).toMatch(/^translateY\(.+\)$/);
        }
    });

    it('keeps focus inside search fields and reserves glass for supported surfaces', () => {
        const surfaces = parse('feature-surfaces.css');
        const toolbar = parse('store-listing-toolbar.css');
        const field = '.reserve-list-search .ant-input-affix-wrapper';
        const ring = findRule(surfaces, field);
        expect(ring.selectors).toEqual(['.reserve-search-header > .reserve-search-field', '.reserve-list-search .ant-input-affix-wrapper']);
        expect(declarations(ring)).toMatchObject({
            '--reserve-search-focus': 'inset 0 0 0 1px var(--c-text-secondary)',
            '--reserve-glass-focus': 'var(--reserve-search-focus)',
        });
        expect(declarations(findRule(toolbar, field + ':focus-within:not(.ant-input-affix-wrapper-disabled, [class*="status-"])')))
            .toMatchObject({ 'border-color': 'transparent', 'box-shadow': 'var(--reserve-search-focus)' });
        expect(declarations(findRule(surfaces, '.reserve-search-field:focus-within'))['box-shadow'])
            .toBe('var(--reserve-search-focus, inset 0 0 0 2px var(--c-text-secondary))');
        expect(declarations(findRule(toolbar, '.reserve-list-search'))['--reserve-list-search-height']).toBe('44px');
        expect(declarations(findRule(toolbar, field + ':not(.ant-input-affix-wrapper-disabled)'))['background-color']).toBe('var(--c-gray-50)');
        expect(declarations(findRule(surfaces, '.reserve-search-field')).background).toBe('var(--c-gray-50, #f9fafb)');
        for (const hint of [findRule(toolbar, '.reserve-list-search input:not(:disabled)::placeholder'),
            findRule(surfaces, '.reserve-search-field input::placeholder')]) {
            expect(declarations(hint)).toMatchObject({ color: 'var(--c-text-secondary)', opacity: '1' });
        }
        const glass = parse('liquid-glass.css');
        const multiline = findRule(glass, 'html[data-surface="glass"] .reserve-form-field:is(textarea, :has(textarea))');
        expect(declarations(multiline)['border-radius']).toBe('20px');
        const single = multiline.prev();
        expect(single.selector).toContain(':where(.reserve-list-search) .ant-input-affix-wrapper');
        expect(declarations(single)['border-radius']).toBe('999px');
        let glassFields;
        glass.walkRules(rule => {
            if (declarations(rule)['box-shadow']?.includes('--reserve-field-edge')) glassFields = rule;
        });
        expect(glassFields.parent.params).toContain('prefers-reduced-transparency: reduce');
        expect(glassFields.parent.params).toContain('forced-colors: active');
        expect(glassFields.selector).toContain('input:disabled:not([type="file"])');
        for (const condition of ['[data-surface="glass"]', '.reserve-form-field', '.reserve-form-date-trigger',
            '.reserve-search-field', '.reserve-chat-composer', ':disabled', 'status-error', 'status-warning', 'aria-invalid']) {
            expect(glassFields.selector).toContain(condition);
        }
    });

    it('preserves each retry button variant press rule and the shared reduced-motion gates', () => {
        const buttons = parse('components-and-forms.css');
        const element = document.createElement('button');
        for (const [variant, transform, opacity] of [['ghost', 'scale(0.94)', '0.5'], ['ghost-sm', 'scale(0.95)', '0.5'], ['outline', 'scale(0.96)', '0.88']]) {
            element.className = `reserve-btn reserve-btn--${variant} reserve-retry-button`;
            const matching = [];
            buttons.walkRules(rule => {
                if (rule.parent.type === 'root' && rule.selectors.some(selector => selector.includes(':active')
                    && element.matches(selector.replaceAll(':active', '')))) matching.push(rule);
            });
            // 재시도 전용 규칙이 우선순위로 버튼 변형을 덮어쓰지 않게 한다.
            expect(matching).toHaveLength(1);
            expect(declarations(matching[0])).toMatchObject({ transform, opacity });
        }
        expect(findRule(buttons, '.reserve-retry-button:active:not(:disabled)')).toBeUndefined();
        const reduced = findRule(parse('feature-surfaces.css'), '.reserve-btn:active:not(:disabled)', '(prefers-reduced-motion: reduce)');
        expect(declarations(reduced).transform).toBe('none');
        expect(reduced.nodes.find(node => node.prop === 'transform').important).toBe(true);
        expect(declarations(findRule(parse('icons.css'), '.anticon.reserve-ui-icon.anticon-spin > svg', '(prefers-reduced-motion: reduce)')).animation).toBe('none');
    });

    it('좁은 화면에서도 내 정보 수정의 아이콘과 글자를 한 줄로 유지하고 골격에 같은 자리를 둬요', () => {
        const css = parse('navigation-and-media.css');
        const spacing = [];
        css.walkRules(rule => {
            if (!rule.selector.includes('.reserve-member-edit-')) return;
            const style = declarations(rule);
            if (rule.selector.includes('.anticon')) expect(style.display).not.toBe('none');
            if (rule.selector.includes('.reserve-member-edit-label')) expect(style['flex-direction'] ?? 'row').toBe('row');
            if (rule.selector.includes('.reserve-skeleton-text')) spacing.push(style['padding-inline-start']);
        });
        expect(spacing).toEqual(['calc(1em + 6px)']);
        expect(declarations(findRule(css, '.reserve-member-edit-label'))).toMatchObject({
            display: 'inline-flex', 'white-space': 'nowrap', gap: '6px',
        });
    });

    it('문의 유형은 네 열의 두 글자에 맞춰 필요한 경우에만 좌우 여백을 줄여요', () => {
        const css = parse('interactions.css');
        expect(declarations(findRule(css, '.reserve-inquiry-types .reserve-segmented-btn--wrap'))).toMatchObject({
            padding: '9px clamp(8px, 50% - 1em - 2px, 15px)', 'font-size': '14px', 'word-break': 'keep-all',
        });
    });

    it('예약 시간·회차, 문의 유형, 관리 패널과 프로필 탭은 목록 필터와 같은 선택 색을 사용해요', () => {
        const css = parse('navigation-and-media.css');
        const filter = '.reserve-list-filter-group .reserve-segmented-btn--';
        const slot = '.rsv-time-pill';
        const active = slot + '.rsv-selected';
        const filled = '.reserve-segmented--filled > .reserve-segmented-btn';
        const hover = ':hover:not(:disabled)';
        const pointer = '(hover: hover) and (pointer: fine)';
        for (const [state, button, background, hovered] of [
            ['wrap', slot, 'var(--c-gray-100)', 'var(--c-gray-200)'],
            ['active', active, 'var(--c-gray-700)', 'var(--c-gray-800)'],
        ]) {
            const rule = css.nodes.find(node => node.type === 'rule' && node.selectors.includes(filter + state));
            const choice = state === 'active' ? filled + '--active' : filled;
            const tab = '.reserve-pill-tabs .ant-tabs-tab';
            expect(rule.selectors).toContain(state === 'active' ? tab + '.ant-tabs-tab-active:not(.ant-tabs-tab-disabled)' : tab);
            expect(rule.selectors).toContain('.reserve-route-panel-tab' + (state === 'active' ? '.is-active' : ''));
            expect(rule.selectors).toContain(button);
            expect(rule.selectors).toContain(choice);
            expect(declarations(rule)['background-color']).toBe(background);
            const highlight = findRule(css, filter + state + hover, pointer);
            expect(highlight.selectors).toContain(button + hover);
            expect(highlight.selectors).toContain(choice + hover);
            expect(highlight.selectors).toContain(tab + (state === 'active' ? '-active' : '') + ':hover:not(.ant-tabs-tab-disabled)');
            expect(declarations(highlight)['background-color']).toBe(hovered);
        }
        const borders = [];
        css.walkRules(rule => {
            if (rule.selector.includes(slot) && declarations(rule)['border-color']) borders.push(declarations(rule)['border-color']);
        });
        expect(borders).toEqual(['transparent', 'ButtonText']);
        expect(declarations(findRule(css, active, '(forced-colors: active)'))['border-color']).toBe('ButtonText');
        expect(declarations(findRule(css, filled + '--active', '(forced-colors: active)'))['border-color']).toBe('ButtonText');
        expect(declarations(findRule(css, '.reserve-pill-tabs .ant-tabs-tab-active', '(forced-colors: active)'))['border-color']).toBe('ButtonText');
    });

    it('575px 이하 예약·웨이팅 목록은 아이콘 자리 없이 버튼 사이에 8px만 남겨요', () => {
        const css = parse('interactions.css');
        const mobile = '(max-width: 575px)';
        const row = '.reserve-reservation-actions.reserve-list-row-actions';
        expect(declarations(findRule(css, row, mobile))).toEqual({ 'column-gap': '8px' });
        expect(declarations(findRule(parse('store-listing-toolbar.css'), '.reserve-list-row-actions')).gap).toBe('14px');
        const selector = '.reserve-reservation-actions :is(button, a) .anticon';
        const rule = findRule(css, selector, mobile);
        expect(declarations(rule).display).toBe('none');
        expect(rule.selectors).toEqual([selector, '.reserve-reservation-actions .reserve-btn--icon-label .reserve-btn__leading']);
        const actions = '.reserve-reservation-row-side > .reserve-reservation-actions';
        expect(declarations(findRule(parse('feature-surfaces.css'), actions))).toMatchObject({
            'max-width': '100%', 'flex-wrap': 'wrap', 'row-gap': '4px',
        });
    });

    it('does not overlay theme-colored AntD progress bars on the white carousel indicators', () => {
        const css = parse('navigation-and-media.css');
        const overlay = findRule(css, '.reserve-carousel .slick-dots li::after');
        expect(declarations(overlay).display).toBe('none');
        expect(overlay.nodes.find(node => node.prop === 'display').important).toBe(true);
        expect(declarations(findRule(css, '.reserve-carousel .slick-dots li.slick-active button')).background).toBe('#fff');
    });

    it('leaves profile image cropping to the shared account Avatar', () => {
        const css = parse('feature-surfaces.css');
        expect(findRule(css, '.reserve-messenger-settings-avatar img')).toBeUndefined();
        expect(declarations(findRule(css, '.reserve-messenger-settings-avatar'))).toEqual({ 'flex-shrink': '0', 'line-height': '0' });
    });

    it('zooms card photos only for a fine hover pointer and retains reduced-motion protection', () => {
        const css = parse('components-and-forms.css');
        const selector = '.reserve-card.ant-card-hoverable:hover .reserve-card-image';
        const zoom = findRule(css, selector, '(hover: hover) and (pointer: fine)');
        expect(declarations(zoom).transform).toBe('scale(1.05)');
        css.walkRules(selector, rule => { expect(rule.parent.type).toBe('atrule'); });
        expect(declarations(findRule(css, selector, '(prefers-reduced-motion: reduce)')).transform).toBe('none');
    });

    it('clips each normal gallery slide without targeting the original-image preview', () => {
        const css = parse('feature-surfaces.css');
        expect(declarations(findRule(css, '.reserve-store-gallery .ant-image'))).toMatchObject({
            'border-radius': radius.xl, overflow: 'hidden', 'clip-path': `inset(0 round ${radius.xl})`,
        });
        expect(declarations(findRule(css, '.reserve-store-gallery .ant-image-img'))['border-radius']).toBe('inherit');
    });

    it('owns route entry motion on the stable parent including skeletons and suppresses child entrances', () => {
        const css = parse('discovery-motion.css');
        for (const direction of ['right', 'left']) {
            const parent = `.reserve-route-entry--from-${direction}`;
            const entry = findRule(css, parent, '(prefers-reduced-motion: no-preference)');
            expect(entry.selectors).toEqual([parent]);
            expect(declarations(entry).animation).toContain(`reserve-discovery-page-from-${direction}`);
            expect(declarations(findRule(css, parent, '(prefers-reduced-motion: reduce)')).animation).toBe('none');
        }
        const childEntrance = findRule(css, '.ant-layout-content .fade-in-up');
        expect(declarations(childEntrance).animation).toBe('none');
        expect(childEntrance.nodes.find(node => node.prop === 'animation').important).toBe(true);
    });

    it('keeps date fields stable and shares button press feedback with guest steps and store links', () => {
        const buttons = parse('components-and-forms.css');
        const surfaces = parse('feature-surfaces.css');
        const date = '.reserve-cal-trigger:not(.reserve-form-time-trigger)';
        const step = '.reserve-guest-count-step';
        const pressed = findRule(buttons, '.reserve-btn--secondary:active:not(:disabled)');
        for (const selector of [date, step]) {
            expect(findRule(buttons, `${selector}:active:not(:disabled)`)).toBe(selector === date ? undefined : pressed);
            expect(declarations(findRule(surfaces, selector, '(prefers-reduced-motion: reduce)')).transition).toBe('none');
            expect(declarations(findRule(surfaces, `${selector}:active`, '(prefers-reduced-motion: reduce)')).transform).toBe('none');
        }
        expect(pressed.selectors).not.toContain('.rsv-tap-btn:active:not(:disabled)');
        const link = 'a.reserve-store-list-row-link[href]';
        const normalRule = selector => surfaces.nodes.find(node => node.type === 'rule' && node.selectors.includes(selector));
        const pressOrigin = selector => surfaces.nodes.find(node => node.type === 'rule' && node.selectors.includes(selector)
            && node.nodes.some(entry => entry.prop === 'transform-origin'));
        const cardSelector = '.reserve-card:has(.reserve-store-card-hit)';
        const cardPressedSelector = '.reserve-card:has(.reserve-store-card-hit:active)';
        const card = declarations(buttons.nodes.find(node => node.type === 'rule' && node.selectors.includes(cardPressedSelector)));
        expect(card).toMatchObject({ transform: 'scale(0.98)', opacity: '0.88' });
        const pressedCard = '.reserve-reservation-summary-card:has(.reserve-tap-card__trigger:active)';
        const reservationCard = `${pressedCard} .reserve-reservation-summary-card-details`;
        const reservationDetail = '.reserve-reservation-row-detail';
        const reservationLead = '.reserve-reservation-row-lead';
        const pressedLead = `${reservationLead}:has(${reservationDetail}:active)`;
        const reservationContent = '.reserve-reservation-row-detail-content';
        const reservationPressedContent = `${reservationDetail}:active > span`;
        expect(findRule(buttons, pressedCard)).toBeUndefined();
        expect(declarations(findRule(buttons, '.reserve-reservation-summary-card-heading'))['z-index']).toBe('1');
        expect(normalRule(`${pressedLead} > ${reservationContent} > span`)).toBeUndefined();
        expect(normalRule(pressedCard)).toBeUndefined();
        expect(normalRule(reservationDetail + ':active')).toBeUndefined();
        const detailPress = normalRule(reservationPressedContent);
        expect(detailPress.selectors).toEqual([reservationPressedContent, reservationCard]);
        expect(declarations(detailPress)).toMatchObject({ transform: 'translateX(4px) scale(0.97)', opacity: '0.88' });
        expect(declarations(normalRule(`.reserve-reservation-row--priced ${reservationContent}`))).toMatchObject({
            display: 'grid', 'grid-template-columns': 'var(--reserve-store-list-image-size) minmax(0, 1fr)',
            flex: '1 1 0', 'min-width': '0', 'align-items': 'center', gap: 'inherit',
        });
        const pricedReservation = '.reserve-reservation-row--priced';
        const waitingRow = '.reserve-myreservation-row > .reserve-reservation-row:not(.reserve-reservation-row--priced)';
        const storedMotion = '(prefers-reduced-motion: no-preference)';
        expect(normalRule('.reserve-reservation-summary-card-details')).toBe(normalRule(`${reservationDetail} > span`));
        expect(declarations(normalRule(`${reservationDetail} > span`))).toMatchObject({
            'transform-origin': 'left center', transition: 'transform 0.12s ease, opacity 0.12s ease',
        });
        expect(findRule(surfaces, `${pricedReservation} ${pressedLead} > ${reservationContent}`, storedMotion)).toBeUndefined();
        expect(findRule(surfaces, `${pricedReservation} ${pressedLead} > ${reservationContent} > span`, storedMotion)).toBeUndefined();
        expect(findRule(surfaces, `${pricedReservation} ${pressedLead} + .reserve-reservation-row-side`, storedMotion)).toBeUndefined();
        for (const row of [pricedReservation, waitingRow]) {
            expect(findRule(surfaces, `${row} ${reservationPressedContent}`)).toBeUndefined();
        }
        expect(findRule(surfaces, '.reserve-reservation-row:has(.reserve-tap-card__trigger:active)')).toBeUndefined();
        expect(declarations(findRule(surfaces, reservationLead + ':has(' + reservationDetail + ':focus-visible)')).outline)
            .toBe('var(--reserve-focus-ring)');
        expect(declarations(normalRule(reservationLead))).toMatchObject({ flex: '1 1 0', 'padding-inline': '0 var(--reserve-store-list-column-gap)' });
        expect(declarations(normalRule(reservationDetail + '::before'))).toMatchObject({ position: 'absolute', inset: '0' });
        expect(declarations(normalRule('.reserve-booking-store-link'))['z-index']).toBe('1');
        expect(declarations(normalRule('.reserve-booking-cover:has(.reserve-booking-photo) + .reserve-reservation-summary-card-body')).position).toBe('relative');
        expect(declarations(normalRule('.reserve-reservation-row-main'))['align-items']).toBe('stretch');
        expect(declarations(normalRule('.reserve-reservation-row-side'))).toMatchObject({
            'grid-auto-rows': 'minmax(var(--reserve-reservation-side-line-height), max-content)', 'align-items': 'center',
            'min-width': 'min(56%, clamp(160px, 26%, 300px))',
        });
        const pricedRows = '.reserve-reservation-row--priced :is(.reserve-reservation-row-copy, .reserve-reservation-row-side)';
        expect(declarations(normalRule(pricedRows))).toMatchObject({
            'grid-template-rows': 'minmax(var(--reserve-reservation-title-line-height), max-content) minmax(18px, max-content) minmax(var(--reserve-reservation-side-line-height), max-content)',
            'row-gap': '4px',
        });
        expect(declarations(normalRule('.reserve-reservation-row--priced'))['--reserve-reservation-side-line-height']).toBe('24px');
        const actionRow = 'button.reserve-store-list-row-link:enabled';
        expect(normalRule(actionRow + ':active')).toBe(normalRule(link + ':active'));
        expect(findRule(surfaces, reservationPressedContent, '(min-width: 768px)')).toBeUndefined();
        expect(declarations(findRule(surfaces, actionRow + ':active', '(prefers-reduced-motion: reduce)')).transform).toBe('none');
        expect(declarations(findRule(surfaces, reservationCard, '(prefers-reduced-motion: reduce)')).transform).toBe('none');
        for (const target of [`${reservationDetail} > span`, '.reserve-reservation-summary-card-details']) {
            expect(declarations(findRule(surfaces, target, '(prefers-reduced-motion: reduce)')).transition).toBe('none');
        }
        expect(declarations(findRule(surfaces, reservationPressedContent, '(prefers-reduced-motion: reduce)')).transform).toBe('none');
        expect(findRule(surfaces, '.reserve-store-card-shell:has(.reserve-store-card-hit:active)')).toBeUndefined();
        expect(declarations(findRule(buttons, cardSelector, '(prefers-reduced-motion: reduce)')).transition).toBe('none');
        expect(declarations(findRule(buttons, cardPressedSelector, '(prefers-reduced-motion: reduce)')).transform).toBe('none');
        expect(declarations(normalRule(`${link}:active`)).opacity).toBe(card.opacity);
        expect(declarations(normalRule(`${link}:active`)).transform).toBe(card.transform);
        expect(declarations(normalRule(link))).toMatchObject({ transition: 'transform 0.12s ease, opacity 0.12s ease', '-webkit-tap-highlight-color': 'transparent' });
        expect(declarations(pressOrigin(link))['transform-origin']).toBe('left center');
        expect(declarations(findRule(surfaces, `${link}:active`, '(prefers-reduced-motion: reduce)')).transform).toBe('none');
        expect(declarations(findRule(surfaces, link, '(prefers-reduced-motion: reduce)')).transition).toBe('none');
        expect(declarations(normalRule('.reserve-store-list-row-link:active')).opacity).toBeUndefined();
        expect(findRule(surfaces, '.reserve-store-list-row:has(> .reserve-store-list-row-link:is(a[href], button:enabled):hover)',
            '(hover: hover) and (pointer: fine)')).toBeUndefined();
        const feed = parse('feed.css');
        expect(findRule(feed, '.reserve-liked-list-row:has(:is(.reserve-liked-hit, .reserve-liked-title-link):hover)')).toBeUndefined();
        expect(findRule(feed, '.reserve-liked-list-row:has(.reserve-liked-title-link:focus-visible)')).toBeDefined();
        expect(declarations(normalRule('.reserve-store-list-row-image > .reserve-store-list-row-photo:not(.reserve-loading-image)')))
            .toMatchObject({ width: 'auto', height: 'auto', 'max-width': '100%', 'max-height': '100%' });
    });

    it('sizes reservation cards and row photos with the common store layouts', () => {
        const surfaces = parse('feature-surfaces.css');
        const workspace = parse('workspace.css');
        expect(findRule(surfaces, '.rsv-store-grid', '(max-width: 1079px)').selectors).toContain('.reserve-reservation-card-grid');
        const managedGrid = findRule(workspace,
            '.reserve-workspace-layout:not(.is-menu-collapsed) :is(.rsv-mystore-grid, .reserve-reservation-card-grid)', '(min-width: 900px)');
        expect(declarations(managedGrid)['grid-template-columns']).toBe('repeat(auto-fill, minmax(min(100%, 280px), 1fr))');
        const photos = findRule(surfaces, '.reserve-store-list-rows', '(min-width: 768px)');
        expect(photos.selectors).toEqual(expect.arrayContaining(['.reserve-reservation-row', '.reserve-reservation-row-skeleton']));
        expect(declarations(photos)['--reserve-store-list-image-size']).toBe('96px');
        const reservationSpacing = findRule(surfaces, '.reserve-reservation-row', '(min-width: 768px)');
        expect(reservationSpacing.selectors).toContain('.reserve-reservation-row-skeleton');
        expect(declarations(reservationSpacing)).toEqual({
            '--reserve-reservation-row-padding': 'calc(var(--reserve-store-list-row-spacing) / 2)',
        });
    });

    it('fills the mobile message route dynamically without changing the home viewport or removing the safe area', () => {
        const css = parse('feature-surfaces.css');
        const mobile = '(max-width: 767.98px)';
        expect(declarations(findRule(css, '.reserve-app-layout--messages', mobile))).toMatchObject({ height: '100dvh', 'min-height': '0' });
        expect(declarations(findRule(css, '.reserve-app-layout--messages > .ant-layout-content', mobile))).toMatchObject({ flex: '1', 'min-height': '0', overflow: 'hidden' });
        for (const layer of ['.reserve-route-skeleton--messages', '.reserve-route-skeleton--messages > [aria-hidden="true"]']) {
            expect(declarations(findRule(css, layer, mobile))).toMatchObject({ height: '100%', 'min-height': '0' });
        }
        expect(declarations(findRule(css, '.reserve-messenger--page', mobile))).toMatchObject({ height: '100%', 'min-height': '0' });
        expect(declarations(findRule(css, '.reserve-messenger-footer')).padding).toContain('env(safe-area-inset-bottom, 0px)');
    });
});
