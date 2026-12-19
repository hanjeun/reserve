import { expect, test } from '@playwright/test';

const user = { id: 41, name: '테스트 고객', email: 'input@example.test', role: 'USER', provider: 'LOCAL', termsAgreed: true };
const pageOf = { content: [], page: { number: 0, totalElements: 0, totalPages: 0 } };

test.beforeEach(async ({ page }) => {
    await page.route('**/api/**', route => {
        const path = new URL(route.request().url()).pathname;
        if (!path.startsWith('/api/')) return route.continue();
        if (path === '/api/auth/session') { return route.fulfill({ json: { success: true, data: { member: user, refreshPossible: false } } }); }
        const data = path === '/api/member/me' ? user
            : /\/unread$/.test(path) ? 0
                : path === '/api/business/my/status' ? { status: 'NONE' }
                    : path === '/api/notices/highlights' ? [] : pageOf;
        return route.fulfill({ json: { success: true, data } });
    });
});

test('home messages opens the desktop panel in place and keeps the mobile route', async ({ page, isMobile }) => {
    await page.goto('/');
    const home = page.locator('.reserve-discovery-home');
    await expect(home).toBeVisible();
    await page.getByRole('link', { name: '메시지', exact: true }).click();
    if (isMobile) {
        await expect(page).toHaveURL(/\/messages$/);
        await expect(page.locator('.reserve-messages-page')).toBeVisible();
        await expect(page.locator('.reserve-messenger-launcher-wrap')).toHaveCount(0);
    } else {
        await expect(page).toHaveURL(url => url.pathname === '/' && url.searchParams.has('region') && url.searchParams.get('region') === 'all');
        await expect(home).toBeVisible();
        await expect(page.getByRole('dialog', { name: '메시지', exact: true })).toBeVisible();
    }
});

test('guide links share footer neutral, hover, keyboard focus, and current states', async ({ page }) => {
    await page.goto('/guide/user');
    const nav = page.getByRole('navigation', { name: '이용안내' });
    const current = nav.getByRole('link', { name: '사용자 이용안내' });
    const next = nav.getByRole('link', { name: '사업자 이용안내' });
    await expect(current).toHaveAttribute('aria-current', 'page');
    await expect(current).toHaveCSS('text-decoration-line', 'underline');
    await expect(next).not.toHaveAttribute('aria-current', 'page');
    await expect(next).toHaveCSS('text-decoration-line', 'none');
    const primary = await current.evaluate(link => getComputedStyle(link).color);
    const neutral = await next.evaluate(link => getComputedStyle(link).color);
    expect(neutral).not.toBe(primary);
    await expect(page.locator('.reserve-app-footer-link').first()).toHaveCSS('color', neutral);
    await next.hover();
    await expect(next).toHaveCSS('color', primary);
    await expect(next).toHaveCSS('text-decoration-line', 'underline');
    await page.mouse.move(0, 0);
    await expect(next).toHaveCSS('color', neutral);
    await expect(next).toHaveCSS('text-decoration-line', 'none');
    const withIcon = page.getByRole('link', { name: '가게 탐색하기', exact: true });
    await expect(withIcon.locator('svg')).toHaveCount(1);
    await withIcon.hover();
    await expect(withIcon).toHaveCSS('color', primary);
    await expect(withIcon).toHaveCSS('text-decoration-line', 'none');
    await current.focus();
    await current.press('Tab');
    await expect(next).toBeFocused();
    await expect(next).toHaveCSS('color', primary);
    await expect(next).toHaveCSS('text-decoration-line', 'underline');
    await withIcon.focus();
    await expect(withIcon).toHaveCSS('text-decoration-line', 'underline');
    await next.click();
    const selected = nav.getByRole('link', { name: '사업자 이용안내' });
    await expect(selected).toHaveAttribute('aria-current', 'page');
    await expect(selected).toHaveCSS('color', primary);
    await expect(selected).toHaveCSS('text-decoration-line', 'underline');
    await expect(current).not.toHaveAttribute('aria-current', 'page');
    await expect(current).toHaveCSS('color', neutral);
});

test('choice-only chat and profile settings retain focus without editable keyboard inputs', async ({ page }, testInfo) => {
    await page.goto('/messages');
    await page.getByRole('button', { name: '설정', exact: true }).click();
    const color = page.getByRole('combobox', { name: '내 말풍선 색' });
    const appAccent = () => page.locator('html').evaluate(root => getComputedStyle(root).getPropertyValue('--c-primary'));
    const initialAccent = await appAccent();
    await expect(color).toHaveAttribute('readonly', '');
    await expect(color).toHaveAttribute('inputmode', 'none');
    await color.click();
    await expect(color).toHaveAttribute('aria-expanded', 'true');
    await page.getByText('틸', { exact: true }).click();
    await expect(color).toHaveAttribute('aria-expanded', 'false');
    await expect(color).toBeFocused();
    await color.press('ArrowDown');
    await color.press('ArrowDown');
    await color.press('Enter');
    const background = page.getByRole('combobox', { name: '대화 배경색' });
    const choices = page.locator('.reserve-chat-preferences .reserve-chat-color-option');
    await expect(choices).toHaveText(['로즈', '기본']);
    await expect(color).toBeFocused();
    await expect(background).toHaveAttribute('readonly', '');
    await expect(background).toHaveAttribute('inputmode', 'none');
    await background.click();
    await page.getByText('민트', { exact: true }).click();
    await expect(background).toBeFocused();
    await expect(choices).toHaveText(['로즈', '민트']);
    expect(await appAccent()).toBe(initialAccent);
    await expect(page.getByRole('region', { name: '대화 환경' })).toContainText('앱의 포인트 색은 바뀌지 않아요.');
    await color.click();
    await expect(color).toHaveAttribute('aria-expanded', 'true');
    await page.screenshot({ path: testInfo.outputPath('chat-choice-only.png') });
    await color.press('Escape');
    await page.goto('/my-page');
    await expect(page.getByText('내 정보 수정', { exact: true })).toBeVisible();
    await expect(page.locator('.reserve-chat-preferences')).toHaveCount(0);
    const selects = page.locator('.reserve-form-select input[role="combobox"]');
    await expect(selects).toHaveCount(2);
    for (const input of await selects.all()) {
        await expect(input).toHaveAttribute('readonly', '');
        await expect(input).toHaveAttribute('inputmode', 'none');
    }
});

for (const destination of ['search', 'my-page']) {
    test(`a delayed ${destination} chunk uses its own static skeleton before the page commits`, async ({ page, isMobile }, testInfo) => {
        let requested = false;
        let release;
        const gate = new Promise(resolve => { release = resolve; });
        const module = destination === 'search' ? 'Search/index.jsx' : 'member/MyPage.jsx';
        await page.route(`**/src/pages/${module}*`, async route => {
            requested = true;
            await gate;
            await route.continue();
        });
        await page.goto('/');
        await expect(page.locator('.reserve-discovery-home')).toBeVisible();
        try {
            // 지연시킨 모듈을 기다리지 않고 렌더된 링크로 이동한다.
            if (destination === 'search') {
                await page.getByRole('link', { name: '통합 검색' }).evaluate(link => link.click());
            } else {
                await page.getByRole('button', { name: '내 계정 메뉴 열기' }).click();
                await page.getByRole('menuitem', { name: /테스트 고객님/ }).evaluate(item => item.click());
            }
            await expect.poll(() => requested).toBe(true);
            const skeleton = page.locator(`.reserve-route-skeleton--${destination}`);
            await expect(skeleton).toBeVisible();
            await expect(skeleton).toHaveCSS('animation-name', 'none');
            await expect(skeleton).toHaveCSS('padding-left', '0px');
            await expect(skeleton.locator('input,button,a')).toHaveCount(0);
            await expect(page.locator('.reserve-discovery-home')).toBeHidden();
            if (destination === 'search') {
                await expect(skeleton.locator('.reserve-route-search-domain')).toHaveCount(6);
                await expect(skeleton.locator('.reserve-search-header')).toBeVisible();
            } else {
                await expect(skeleton.locator('.reserve-my-page-skeleton-card')).toHaveCount(6);
                await expect(skeleton.getByText('요금제 관리')).toHaveCount(1);
                await expect(skeleton.locator('.reserve-my-page-skeleton-grid')).toHaveCSS('flex-direction', isMobile ? 'column' : 'row');
            }
            const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
            expect(overflow).toBe(false);
            await page.screenshot({ path: testInfo.outputPath(`${destination}-skeleton.png`) });
        } finally {
            release();
        }
        await expect(page.locator('.reserve-route-skeleton')).toHaveCount(0);
        if (destination === 'search') {
            const field = page.getByRole('searchbox', { name: '가게 이름, 지역 또는 서비스 검색' });
            await expect(field).toBeFocused();
            await expect(field).not.toHaveAttribute('readonly', '');
            await field.fill('카페');
            await expect(field).toHaveValue('카페');
        } else {
            await expect(page.getByText('내 정보 수정', { exact: true })).toBeVisible();
        }
    });
}

test('search authentication bootstrap avoids a second blank header above the search skeleton', async ({ page }) => {
    let requested = false;
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    await page.route('**/api/auth/session', async route => {
        requested = true;
        await gate;
        await route.fulfill({ json: { success: true, data: { member: user, refreshPossible: false } } });
    });
    try {
        await page.goto('/search', { waitUntil: 'domcontentloaded' });
        await expect.poll(() => requested).toBe(true);
        await expect(page.locator('.reserve-boot-shell .reserve-search-header')).toBeVisible();
        await expect(page.locator('.reserve-boot-shell-header')).toHaveCount(0);
        await expect(page.locator('.reserve-boot-shell input')).toHaveCount(0);
    } finally {
        release();
    }
    await expect(page.getByRole('searchbox')).toBeFocused();
});
