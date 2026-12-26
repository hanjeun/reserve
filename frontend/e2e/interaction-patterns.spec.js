import { expect, test } from '@playwright/test';

const account = { id: 41, name: '브라우저 검사 사용자', email: 'interaction@example.test', role: 'USER', termsAgreed: true };
const emptyPage = { content: [], page: { number: 0, totalElements: 0, totalPages: 0 } };
const supportThread = {
    roomId: 41, type: 'SUPPORT', title: 'RESERVE 고객지원', counterpartName: 'RESERVE 고객지원',
    viewerRole: 'MEMBER', canSend: true, messages: [],
};

const ok = (route, data) => route.fulfill({ json: { success: true, data } });

async function mockApi(page, user = null) {
    await page.route('**/api/**', async route => {
        const path = new URL(route.request().url()).pathname;
        if (!path.startsWith('/api/')) return route.continue();
        if (path === '/api/auth/session') { return route.fulfill({ json: { success: true, data: { member: user, refreshPossible: false } } }); }
        if (path === '/api/member/me' || (path === '/api/auth/refresh' && !user)) {
            if (path === '/api/member/me' && user) return ok(route, user);
            return route.fulfill({ status: 401, json: { success: false, message: '세션이 없습니다.' } });
        }
        if (path === '/api/chat/unread' || path === '/api/chat/my/unread') return ok(route, 0);
        if (path === '/api/chat/conversations' || path === '/api/chat/store-inbox') return ok(route, emptyPage);
        if (path === '/api/chat/support' || path === '/api/chat/support/open') return ok(route, supportThread);
        if (path === '/api/chat/intro/support') return ok(route, {
            configured: true, greeting: '서비스 이용에 관해 궁금한 점을 남겨주세요.',
            displayName: 'RESERVE 고객지원', items: [{ question: '예약 내역을 확인하고 싶어요', answer: null }],
        });
        if (path === '/api/chat/images/config') return ok(route, { enabled: false, maxBytes: 8 * 1024 * 1024 });
        if (/^\/api\/chat\/rooms\/\d+\/messages$/.test(path)) return ok(route, []);
        if (/^\/api\/chat\/rooms\/\d+\/read$/.test(path)) return ok(route, null);
        if (path === '/api/notices/highlights') return ok(route, []);
        return ok(route, emptyPage);
    });
}

async function pressWithoutClick(page, locator, assertion) {
    const box = await locator.boundingBox();
    expect(box).not.toBeNull();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    try {
        await assertion();
    } finally {
        await page.mouse.move(0, 0);
        await page.mouse.up();
    }
}

async function tabTo(page, locator, maxTabs = 12) {
    for (let count = 0; count < maxTabs; count += 1) {
        await page.keyboard.press('Tab');
        if (await locator.evaluate(element => element === document.activeElement)) return;
    }
    throw new Error('Keyboard Tab did not reach the expected control');
}

test.beforeEach(async ({ page, context }) => {
    await context.clearCookies();
    await page.addInitScript(() => {
        // 하위 프레임의 저장소 초기화가 부모 탭에 계정 변경으로 전달되지 않게 해요.
        if (window !== window.top) return;
        window.localStorage.clear();
        window.sessionStorage.clear();
    });
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'no-preference' });
});

test('guest header uses matching neutral icon links and keyboard focus', async ({ page, isMobile }) => {
    await mockApi(page);
    await page.goto('/');
    const search = page.getByRole('link', { name: '통합 검색' });
    const login = page.locator('.reserve-header-inner').getByRole('link', { name: '로그인', exact: true });
    const start = page.locator('.reserve-header-inner').getByRole('link', { name: '회원가입', exact: true });
    await expect(search).toBeVisible();
    await expect(login).toBeVisible();
    await expect(start).toBeVisible();
    await expect(login).toHaveAttribute('href', '/login');
    await expect(start).toHaveAttribute('href', '/signup');

    if (!isMobile) {
        for (const control of [search, login, start]) {
            await control.hover();
            await expect.poll(() => control.evaluate(element => {
                const surface = getComputedStyle(element, '::before');
                return { background: surface.backgroundColor, opacity: surface.opacity, width: surface.width, height: surface.height, radius: surface.borderRadius };
            })).toEqual({ background: 'rgb(249, 250, 251)', opacity: '1', width: '32px', height: '32px', radius: '50%' });
            await expect(control).toHaveCSS('width', '44px');
            await expect(control).toHaveCSS('height', '44px');
            await expect(control).toHaveCSS('transform', 'none');
            await pressWithoutClick(page, control, async () => {
                await expect(control).toHaveCSS('transform', 'none');
            });
        }
    }

    await page.goto('/');
    for (const control of [search, login, start]) {
        await tabTo(page, control);
        await expect(control).toHaveCSS('outline-color', 'rgb(139, 149, 161)');
        await expect(control).toHaveCSS('outline-width', '1px');
        expect(await control.evaluate(element => element.matches(':focus-visible'))).toBe(true);
    }

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await pressWithoutClick(page, start, async () => {
        await expect(start).toHaveCSS('transform', 'none');
    });
});

test('contextual header back stays beside RESERVE on desktop and mobile', async ({ page }) => {
    await mockApi(page);
    await page.goto('/login');

    const back = page.getByRole('button', { name: '이전 화면으로 돌아가기' });
    const logo = page.getByRole('link', { name: 'RESERVE 홈' });
    await expect(back).toBeVisible();
    await expect(logo).toBeVisible();
    await expect(page.locator('.reserve-header-brand')).toHaveCSS('gap', '4px');
    await expect.poll(() => page.locator('.reserve-header-brand').evaluate(brand => {
        const backBox = brand.querySelector('.reserve-header-back').getBoundingClientRect();
        const logoBox = brand.querySelector('.reserve-header-logo').getBoundingClientRect();
        return logoBox.left - backBox.right;
    })).toBeCloseTo(4, 1);

    const positions = await page.locator('.reserve-header-brand').evaluate((brand) => {
        const backBox = brand.querySelector('.reserve-header-back')?.getBoundingClientRect();
        const logoBox = brand.querySelector('.reserve-header-logo')?.getBoundingClientRect();
        return { backBox, logoBox };
    });
    expect(positions.backBox).not.toBeNull();
    expect(positions.logoBox).not.toBeNull();
    // 소수점 반올림은 허용하되 1px 간격 회귀는 감지한다.
    expect(positions.logoBox.left - positions.backBox.right).toBeCloseTo(4, 1);
});

test('messenger uses neutral controls, a clear composer focus, and reduced press motion', async ({ page, isMobile }) => {
    await mockApi(page, account);
    await page.goto('/');
    const launcher = page.getByRole('button', { name: '메시지 열기' });
    await expect(launcher).toBeVisible();
    await launcher.click();
    const homeAction = page.getByRole('button', { name: /고객지원에 문의/ });
    await expect(homeAction).toBeVisible();

    if (!isMobile) {
        const close = page.getByRole('button', { name: '메시지 닫기' }).first();
        await close.hover();
        await expect.poll(() => close.evaluate(element => {
            const surface = getComputedStyle(element, '::before');
            return { background: surface.backgroundColor, opacity: surface.opacity, radius: surface.borderRadius };
        })).toEqual({ background: 'rgb(249, 250, 251)', opacity: '1', radius: '10px' });
        await expect(close).toHaveCSS('transform', 'none');
        await pressWithoutClick(page, close, async () => {
            await expect(close.locator('.anticon')).toHaveCSS('scale', '0.96');
            await expect(close).toHaveCSS('transform', 'none');
        });
        await pressWithoutClick(page, homeAction, async () => {
            await expect(homeAction).toHaveCSS('transform', 'matrix(0.98, 0, 0, 0.98, 0, 0)');
        });
    }
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await pressWithoutClick(page, homeAction, async () => {
        await expect(homeAction).toHaveCSS('transform', 'none');
    });
    await homeAction.click();

    const back = page.getByRole('button', { name: '대화 목록으로 돌아가기' });
    const question = page.locator('.reserve-messenger-support-question').first();
    const composer = page.locator('.reserve-chat-composer');
    const input = page.getByRole('textbox', { name: '메시지 입력' });
    await expect(back).toBeVisible();
    await expect(question).toBeVisible();
    await expect(question).toHaveText('예약 내역을 확인하고 싶어요');
    if (!isMobile) {
        await back.hover();
        await expect.poll(() => back.evaluate(element => {
            const surface = getComputedStyle(element, '::before');
            return { background: surface.backgroundColor, opacity: surface.opacity, radius: surface.borderRadius };
        })).toEqual({ background: 'rgb(249, 250, 251)', opacity: '1', radius: '50%' });
        await expect(back).toHaveCSS('transform', 'none');
        await pressWithoutClick(page, back, async () => {
            await expect(back.locator('.anticon')).toHaveCSS('scale', '1');
            await expect(back).toHaveCSS('transform', 'none');
        });
        await question.hover();
        await expect(question).toHaveCSS('color', 'rgb(26, 31, 39)');
        await expect(question).toHaveCSS('border-color', 'rgb(181, 184, 189)');
    }
    await input.click();
    await expect(composer).toHaveCSS('border-color', 'rgb(139, 149, 161)');
    await expect(composer).toHaveCSS('box-shadow', 'none');
    await input.fill('브라우저 상호작용 검사 초안');
    await page.keyboard.press('Tab');
    const tools = page.getByRole('button', { name: '채팅 입력 도구' });
    await expect(tools).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('menuitem', { name: '이모지 선택' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(tools).toBeFocused();
    await page.keyboard.press('Tab');
    const send = page.getByRole('button', { name: '보내기' });
    await expect(send).toBeFocused();
    await expect(send).toHaveCSS('outline-color', 'rgb(139, 149, 161)');
    await expect(send).toHaveCSS('outline-width', '1px');
    expect(await send.evaluate(element => element.matches(':focus-visible'))).toBe(true);
    await pressWithoutClick(page, send, async () => {
        await expect(send).toHaveCSS('transform', 'none');
    });
});
