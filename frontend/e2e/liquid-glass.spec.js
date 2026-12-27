import { expect, test } from '@playwright/test';
import process from 'node:process';
import { installReleasePreview } from './fixtures/reservation-release-preview.js';
import { expectChoiceSpacing } from './fixtures/choice-spacing.js';

const release = process.env.RESERVE_E2E_DIST === 'true';
const fields = '.reserve-glass-beta-select [role="combobox"]';

async function expectOpenAnchor(field) {
    await expect(field).toHaveAttribute('aria-expanded', 'true');
    await expect(field).toHaveAttribute('data-glass-morphing');
    await expect(field.locator(':scope > svg')).toHaveCSS('opacity', '1');
    await expect(field.locator(':scope > span')).not.toHaveCSS('filter', /opacity\(0\)/);
    await expect(field).toHaveCSS('background-image', /gradient/);
}

async function settings(page, theme = 'light', publicBadgePreference = 'BOTH') {
    const state = await installReleasePreview(page, { theme });
    const plan = { business: true, pro: true, registeredStores: 1, unlimitedStoreRegistration: true,
        publicBadgesVisible: true, publicBadgePreference };
    const reply = route => route.fulfill({ json: { success: true, data: plan } });
    await page.route('**/member/plan', reply);
    await page.route('**/member/plan/badge-preference', route => {
        plan.publicBadgePreference = route.request().postDataJSON().preference;
        return reply(route);
    });
    await page.addInitScript(() => localStorage.setItem('reserve:surface', 'glass'));
    await page.goto('/my-page');
    await expect(page.getByRole('radiogroup', { name: '대표 배지' })).toBeVisible();
    return state;
}

test('움직임을 줄여도 CSS 표면과 저장한 선택을 유지하고 WebGL은 생략해요', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const state = await settings(page);
    await expect(page.locator('html')).toHaveAttribute('data-surface', 'glass');
    await expect(page.getByRole('radiogroup', { name: '표면 스타일' })).toHaveCount(1);
    await expect(page.locator('.reserve-liquid-glass, .reserve-glass-beta-control')).toHaveCount(0);
    const theme = page.getByRole('radiogroup', { name: '모양' });
    await theme.getByRole('radio', { name: '다크' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(theme).not.toHaveAttribute('data-glass-moving');
    expect(state.errors).toEqual([]);
});

test.describe('개발 서버의 리퀴드 글래스', () => {
    test.skip(release, '배포 빌드에 없는 개발 서버 전용 표면이에요.');
    test.beforeEach(async ({ page }) => page.emulateMedia({ reducedMotion: 'no-preference' }));

    for (const [side, direction] of [['bottom', '아래'], ['top', '위']]) {
        test(`선택기가 ${direction}로 펼쳐지고 닫힌 뒤 초점이 돌아와요`, async ({ page }) => {
            const state = await settings(page);
            const field = page.locator(fields).first();
            await expect(field).toBeVisible();
            const popup = page.locator('[data-glass-popup]:visible');
            await field.evaluate((el, side) => {
                const target = side === 'bottom' ? 120 : innerHeight - 125;
                window.scrollBy({ top: el.getBoundingClientRect().top - target, behavior: 'instant' });
                const samples = new Set();
                const observer = new MutationObserver(() => {
                    const list = document.querySelector('[data-glass-popup][data-open] [role="listbox"]');
                    if (list) samples.add(getComputedStyle(list).clipPath);
                });
                observer.observe(document.body, { attributes: true, subtree: true, attributeFilter: ['style'] });
                window.finishGlassProbe = () => { observer.disconnect(); return samples.size; };
            }, side);
            await field.click();
            await expect(popup).toHaveAttribute('data-side', side);
            await expect(popup.getByRole('listbox')).toHaveCSS('opacity', '1');
            await expectOpenAnchor(field);
            expect(await page.evaluate(() => window.finishGlassProbe())).toBeGreaterThan(1);
            const box = await popup.boundingBox();
            const trigger = await field.boundingBox();
            expect(Math.abs(box.width - trigger.width)).toBeLessThan(2);
            expect(side === 'bottom' ? box.y >= trigger.y + trigger.height : box.y + box.height <= trigger.y).toBeTruthy();
            if (side === 'bottom') {
                await expect(popup.getByRole('listbox')).toHaveCSS('clip-path', 'none');
                await field.evaluate(el => {
                    const popup = document.querySelector('[data-glass-popup][data-open]');
                    window.reopened = false;
                    const observer = new MutationObserver(() => {
                        if (popup.dataset.side !== 'top' || parseFloat(popup.style.getPropertyValue('--glass-out')) !== 0) return;
                        window.reopened = true;
                        observer.disconnect();
                    });
                    observer.observe(popup, { attributes: true, attributeFilter: ['style'] });
                    window.scrollBy({ top: el.getBoundingClientRect().top - innerHeight + 125, behavior: 'instant' });
                });
                await expect(popup).toHaveAttribute('data-side', 'top');
                await expect.poll(() => page.evaluate(() => window.reopened)).toBe(true);
                await expect(popup.getByRole('listbox')).toHaveCSS('opacity', '1');
            }
            await page.keyboard.press('Escape');
            await expect(popup).toHaveCount(0);
            await expect(field).toBeFocused();
            expect(state.errors).toEqual([]);
        });
    }

    test('좁은 화면에서 대표 배지 선택 면을 이동해요', async ({ page }) => {
        await page.setViewportSize({ width: 320, height: 460 });
        const state = await settings(page, 'dark');
        const group = page.getByRole('radiogroup', { name: '대표 배지' });
        await expect(group).toHaveAttribute('data-glass-host');
        await expectChoiceSpacing(page.getByRole('radiogroup', { name: '표면 스타일' }).getByRole('radio'), 15);
        await group.getByRole('radio', { name: '프로' }).click();
        await expect(group).toHaveAttribute('data-glass-moving');
        await expect(group).not.toHaveAttribute('data-glass-moving');
        await expect(group.locator('[aria-checked="true"] > [data-glass-highlight]')).toHaveCSS('opacity', '1');
        await expect(group.getByRole('radio', { name: '프로' })).toBeChecked();
        expect(await group.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBeTruthy();
        expect(state.errors).toEqual([]);
    });

    for (const [index, label] of ['시스템 기본', '바이올렛'].entries()) {
        test(`좁은 화면에서 ${label} 선택과 글자 너비를 유지해요`, async ({ page }) => {
            await page.setViewportSize({ width: 320, height: 460 });
            if (index === 1) await page.addInitScript(() => localStorage.setItem('reserve:font', 'system'));
            const state = await settings(page, 'dark', 'PRO');
            if (index === 1) await expect(page.locator(fields).first()).toContainText('시스템 기본');
            const field = page.locator(fields).nth(index);
            await field.click();
            await page.getByRole('option', { name: label }).click();
            await expect(field).toContainText(label);
            await expect(page.locator('[data-glass-popup]:visible')).toHaveCount(0);
            expect(await field.locator(':scope > span').evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBeTruthy();
            const stored = await page.evaluate(key => localStorage.getItem(key), index ? 'reserve:accent' : 'reserve:font');
            expect(stored).toBe(index ? 'violet' : 'system');
            expect(state.errors).toEqual([]);
        });
    }

    test('높이가 줄어들면 저장한 강조색을 유지하고 목록 안에서 스크롤해요', async ({ page }) => {
        await page.setViewportSize({ width: 320, height: 460 });
        await page.addInitScript(() => {
            localStorage.setItem('reserve:font', 'system');
            localStorage.setItem('reserve:accent', 'violet');
        });
        const state = await settings(page, 'dark', 'PRO');
        const accent = page.locator(fields).last();
        await expect(accent).toContainText('바이올렛');
        await expect(page.locator(fields).first()).toContainText('시스템 기본');
        const group = page.getByRole('radiogroup', { name: '대표 배지' });
        await expect(group.getByRole('radio', { name: '프로' })).toBeChecked();
        expect(await group.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBeTruthy();
        await page.setViewportSize({ width: 360, height: 250 });
        await accent.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
        await accent.click();
        const list = page.getByRole('listbox');
        await expect(list).toHaveCSS('opacity', '1');
        await expectOpenAnchor(accent);
        expect(await list.evaluate(el => el.scrollHeight > el.clientHeight && el.getBoundingClientRect().bottom <= innerHeight)).toBeTruthy();
        await page.keyboard.press('Escape');
        await expect(accent).toBeFocused();
        expect(state.errors).toEqual([]);
    });

    test('WebGL2가 없어도 선택과 키보드 이동을 유지해요', async ({ page }) => {
        await page.addInitScript(() => {
            const getContext = HTMLCanvasElement.prototype.getContext;
            HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
                return kind === 'webgl2' ? null : getContext.call(this, kind, ...args);
            };
        });
        const state = await settings(page);
        const motion = page.getByRole('radiogroup', { name: '모달 등장 효과' });
        await motion.getByRole('radio', { name: '서서히' }).press('ArrowRight');
        await expect(motion.getByRole('radio', { name: '커지기' })).toBeFocused();
        await expect(motion.getByRole('radio', { name: '커지기' })).toBeChecked();
        await expect(page.locator('.reserve-appearance-section .ant-select')).toHaveCount(2);
        await expect(page.locator('.reserve-liquid-glass, .reserve-glass-beta-control')).toHaveCount(0);
        await page.evaluate(() => {
            window.selectMotion = [];
            document.addEventListener('animationstart', event => {
                if (event.target.matches('.ant-select-dropdown')) window.selectMotion.push(event.animationName);
            });
        });
        await page.locator('.reserve-appearance-section .ant-select').first().click();
        await expect(page.locator('.ant-select-dropdown:visible')).toHaveCount(1);
        await expect.poll(() => page.evaluate(() => window.selectMotion)).toContain('reserve-glass-select-in');
        await page.keyboard.press('Escape');
        await expect(page.locator('.ant-select-dropdown:visible')).toHaveCount(0);
        expect(await page.evaluate(() => window.selectMotion)).toContain('reserve-glass-select-out');
        expect(state.errors).toEqual([]);
    });
});
