import { expect, test } from '@playwright/test';

test.use({ contextOptions: { reducedMotion: 'no-preference' }, screenshot: 'off', trace: 'off', video: 'off' });

async function expectContentEntry(page, destination, direction, { cached = false } = {}) {
    const content = page.locator('.ant-layout-content');
    const skeletonShown = await content.getAttribute('data-skeleton-shown') === 'true';
    if (cached) expect(skeletonShown).toBe(false);
    await expect(content).toHaveCSS('animation-name', 'none');
    const entries = () => page.evaluate(() => window.__reservePageEntries.slice(window.__reservePageEntryCursor)
        .filter(entry => entry.pathname === location.pathname));
    // 골격부터 본문까지 고정된 부모가 한 번만 진입하는지 확인해요.
    await expect.poll(entries).toContainEqual(expect.objectContaining({
        animationName: `reserve-discovery-page-${direction}`,
        destinationAnimation: `reserve-discovery-page-${direction}`,
        contentAnimation: `reserve-discovery-page-${direction}`,
        directionClass: `reserve-route-entry--${direction}`,
        targetIsContent: true,
    }));
    expect(await entries()).toHaveLength(1);
    await expect(destination).toHaveCSS('animation-name', 'none');
    await page.evaluate(() => { window.__reservePageEntryCursor = window.__reservePageEntries.length; });
}

test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
        window.__reservePageEntries = [];
        window.__reservePageEntryCursor = 0;
        document.addEventListener('animationstart', event => {
            if (!event.animationName.startsWith('reserve-discovery-page-from-')) return;
            const content = event.target.closest('.ant-layout-content');
            if (content) window.__reservePageEntries.push({
                pathname: location.pathname,
                animationName: event.animationName,
                destinationAnimation: getComputedStyle(event.target).animationName,
                contentAnimation: getComputedStyle(content).animationName,
                targetIsContent: event.target === content,
                directionClass: [...content.classList].find(name => name.startsWith('reserve-route-entry--')),
            });
        });
    });
    await page.route('**/api/auth/session', route => route.fulfill({ json: { success: true, data: { member: null, refreshPossible: false } } }));
    await page.route('**/api/member/me', route => route.fulfill({
        status: 401,
        json: { success: false, message: '인증이 필요합니다.' },
    }));
    await page.route('**/api/auth/refresh', route => route.fulfill({
        status: 401,
        json: { success: false, message: '세션이 없습니다.' },
    }));
    // 홈 복귀 시 실제 공개 목록 캐시를 사용한다.
    await page.route(/\/api\/stores\?/, route => route.fulfill({
        json: { success: true, data: { content: [], page: { totalElements: 0, totalPages: 0 } } },
    }));
    await page.route(/\/api\/waiting\/stores(?:\?|$)/, route => route.fulfill({
        json: { success: true, data: { content: [], page: { number: 0, totalElements: 0, totalPages: 0, size: 12 } } },
    }));
    await page.route('**/api/feed/config', route => route.fulfill({ json: { success: true, data: { enabled: false } } }));
});

test('touch hover leaves only the selected discovery tab dark', async ({ page, isMobile }) => {
    test.skip(!isMobile, '터치 화면의 잔류 hover를 확인해요.');
    await page.goto('/benefits');
    const nav = page.locator('.reserve-discovery-top-nav');
    const waiting = nav.getByRole('link', { name: '웨이팅' });
    await waiting.hover();
    await expect(nav.locator('[aria-current="page"]')).toHaveText('혜택');
    const muted = await nav.getByRole('link', { name: '탐색' }).evaluate(node => getComputedStyle(node).color);
    await expect(waiting).toHaveCSS('color', muted);
    await expect(nav.locator('[aria-current="page"]')).not.toHaveCSS('color', muted);
});

test('regional swipe follows the finger, cancels, and returns through the cached list', async ({ page, isMobile }) => {
    test.skip(!isMobile, '모바일 지역 목록의 터치 이동을 확인해요.');
    const calls = [];
    await page.route('**/api/stores/regions', route => route.fulfill({ json: {
        success: true, data: [{ name: '서울', count: 1 }, { name: '경기', count: 1 }],
    } }));
    await page.route(/\/api\/stores\?/, route => {
        const region = new URL(route.request().url()).searchParams.get('region');
        if (!region) return route.fallback();
        calls.push(region);
        const id = region === '서울' ? 1 : 2;
        return route.fulfill({ json: { success: true, data: {
            content: [{ id, publicId: `01JQX2HM1MKVG2WRVX1Z70GP7${id}`, name: `${region} 식당` }],
            page: { number: 0, totalElements: 1, totalPages: 1, size: 4 },
        } } });
    });
    await page.goto('/?region=all');
    const panel = page.getByRole('region', { name: '지역별 BEST' });
    const track = panel.locator('.reserve-discovery-regional-track');
    const ink = panel.locator('.ant-tabs-ink-bar');
    const selected = panel.getByRole('tab', { selected: true });
    await panel.scrollIntoViewIfNeeded();
    await expect(panel.getByText('서울 식당')).toBeVisible();
    const cdp = await page.context().newCDPSession(page);
    const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: x ? [{ x, y }] : [] });
    const drag = async dx => {
        const box = await track.boundingBox();
        const x = Math.round(box.x + box.width / 2);
        const y = Math.round(box.y + box.height / 2);
        await touch('touchStart', x, y);
        await touch('touchMove', x + dx, y);
        await expect(track).toHaveCSS('translate', `${dx}px`);
        await expect(ink).not.toHaveCSS('translate', 'none');
        await expect(page.locator('.ant-layout-content')).not.toHaveClass(/swipe-dragging/);
        await touch('touchEnd');
    };
    await drag(-23);
    await expect(track).toHaveCSS('translate', 'none');
    await expect(selected).toHaveText('서울');
    expect(calls).toEqual(['서울']);
    await drag(-112);
    await expect(selected).toHaveText('경기');
    await expect(panel.getByText('경기 식당')).toBeVisible();
    await drag(112);
    await expect(selected).toHaveText('서울');
    await expect(panel.getByText('서울 식당')).toBeVisible();
    expect(calls).toEqual(['서울', '경기']);
    await expect(page.locator('.reserve-discovery-top-nav [aria-current="page"]')).toHaveText('홈');
});

test('top tabs move only their content in the selected direction, including browser back', async ({ page }) => {
    await page.goto('/');
    const header = page.locator('.reserve-header-inner');
    const tabs = page.locator('.reserve-discovery-top-nav');
    const waitingTab = page.getByRole('link', { name: '웨이팅', exact: true });
    const feedTab = page.getByRole('link', { name: '피드', exact: true });
    await expect(page.locator('.reserve-boot-shell')).toHaveCount(0);
    await expect(page.locator('.ant-layout-content > .reserve-discovery-home')).toBeVisible();
    await expect(header).toBeVisible();
    await expect(tabs).toBeVisible();
    const initialHeader = await header.boundingBox();
    const initialTabs = await tabs.boundingBox();
    for (const line of await page.locator('.reserve-discovery-banner--current .reserve-discovery-banner-copy > *').all()) {
        await expect(line).toHaveCSS('animation-name', 'none');
    }

    await waitingTab.click();
    await expect(waitingTab).toHaveAttribute('aria-current', 'page');
    await expect(page.locator('.reserve-explore-page[aria-label="웨이팅 가게"]')).toBeVisible();
    await expect(page.getByText('접수 가능한 가게가 없어요.', { exact: true })).toBeVisible();
    const waitingDestination = page.locator('.ant-layout-content > .reserve-page-container');
    const feedDestination = page.locator('.ant-layout-content > .reserve-feed-page');
    await expectContentEntry(page, waitingDestination, 'from-right');
    await expect(header).toHaveCSS('animation-name', 'none');
    await expect(tabs).toHaveCSS('animation-name', 'none');

    await feedTab.click();
    await expect(feedTab).toHaveAttribute('aria-current', 'page');
    await expect(page.getByText('피드를 준비하고 있어요.', { exact: true })).toBeVisible();
    await expectContentEntry(page, feedDestination, 'from-right');
    await page.goBack();
    await expect(waitingTab).toHaveAttribute('aria-current', 'page');
    await expect(page.locator('.reserve-explore-page[aria-label="웨이팅 가게"]')).toBeVisible();
    await expect(page.getByText('접수 가능한 가게가 없어요.', { exact: true })).toBeVisible();
    await expectContentEntry(page, waitingDestination, 'from-left', { cached: true });
    await expect(waitingDestination).toHaveCSS('transform', 'none');

    // 피드 모듈을 먼저 불러온 뒤 캐시된 오른쪽 진입을 확인한다.
    await page.evaluate(() => { window.__reservePageEntries = []; window.__reservePageEntryCursor = 0; });
    await feedTab.click();
    await expect(feedTab).toHaveAttribute('aria-current', 'page');
    await expect(page.getByText('피드를 준비하고 있어요.', { exact: true })).toBeVisible();
    await expectContentEntry(page, feedDestination, 'from-right', { cached: true });
    await page.evaluate(() => { window.__reservePageEntries = []; window.__reservePageEntryCursor = 0; });
    await page.goBack();
    await expect(waitingTab).toHaveAttribute('aria-current', 'page');
    await expect(page.locator('.reserve-explore-page[aria-label="웨이팅 가게"]')).toBeVisible();
    await expect(page.getByText('접수 가능한 가게가 없어요.', { exact: true })).toBeVisible();
    await expectContentEntry(page, waitingDestination, 'from-left', { cached: true });
    await expect(waitingDestination).toHaveCSS('transform', 'none');
    expect(await header.boundingBox()).toEqual(initialHeader);
    expect(await tabs.boundingBox()).toEqual(initialTabs);
});

test('the header logo stays still while the cached home parent enters once', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByText('아직 추천할 가게가 없어요.', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: '서비스 이용약관', exact: true }).click();
    await expect(page.getByRole('heading', { name: '서비스 이용약관', exact: true })).toBeVisible();
    const logo = page.getByRole('link', { name: 'RESERVE 홈' });
    await logo.click();
    await expect(page).toHaveURL(url => url.pathname === '/' && url.searchParams.get('region') === 'all');
    await expect(logo).not.toHaveClass(/reserve-header-logo--home-motion/);
    await expect(logo).toHaveCSS('animation-name', 'none');
    await expectContentEntry(page, page.locator('.reserve-discovery-home'), 'from-left', { cached: true });
    await expect(page.locator('.ant-layout-content')).not.toHaveAttribute('data-home-logo-entry');
    for (const section of ['location', 'recommended', 'featured', 'shortcuts']) {
        await expect(page.locator(`.reserve-discovery-${section}`)).toHaveCSS('animation-name', 'none');
    }
    const home = await page.locator('.reserve-discovery-home').elementHandle();
    const entriesBefore = await page.evaluate(() => window.__reservePageEntries.length);
    await logo.click();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    expect(await home.evaluate(node => node === document.querySelector('.reserve-discovery-home'))).toBe(true);
    expect(await page.evaluate(() => window.__reservePageEntries.length)).toBe(entriesBefore);
});

test('rapid header back presses produce one collapse and one history move', async ({ page }) => {
    await page.addInitScript(() => {
        const go = window.history.go.bind(window.history);
        window.__reserveHistoryMoves = [];
        // 실제 비동기 POP의 커밋 대기를 늘려 빠른 입력 경쟁을 결정적으로 검사한다.
        window.history.go = delta => {
            window.__reserveHistoryMoves.push(delta);
            return window.setTimeout(() => go(delta), 120);
        };
    });
    // 새 문서의 정적 헤더와 이미 방문한 화면의 도구 진입을 각각 확인해요.
    await page.goto('/login');
    await expect(page.getByRole('heading', { name: '로그인', exact: true })).toBeVisible();
    await expect(page.locator('.reserve-header-back-slot')).toHaveCSS('animation-name', 'none');
    await page.getByRole('link', { name: 'RESERVE 홈' }).click();
    await expect(page.getByText('아직 추천할 가게가 없어요.', { exact: true })).toBeVisible();
    await expect(page.locator('.reserve-header-back')).toHaveCount(0);
    await page.locator('.reserve-header-inner').getByRole('link', { name: '로그인', exact: true }).click();
    await expect(page.getByRole('heading', { name: '로그인', exact: true })).toBeVisible();
    const back = page.getByRole('button', { name: '이전 화면으로 돌아가기' });
    const backSlot = page.locator('.reserve-header-back-slot');
    await expect(back).toHaveCSS('width', '44px');
    await expect(backSlot).toHaveCSS('animation-name', 'reserve-header-back-enter');
    await page.evaluate(async () => {
        const button = document.querySelector('.reserve-header-back');
        const slot = document.querySelector('.reserve-header-back-slot');
        await Promise.all(slot.getAnimations().map(animation => animation.finished));
        window.__reserveHeaderBackAnimations = [];
        document.addEventListener('animationstart', event => {
            if (event.target.classList.contains('reserve-header-back-slot')) {
                window.__reserveHeaderBackAnimations.push(event.animationName);
            }
        });
        // DOM click을 연달아 보내 React/POP 커밋 사이의 입력도 재현한다.
        button.click();
        button.click();
        setTimeout(() => button.click(), 185);
    });
    await expect(page).toHaveURL(url => url.pathname === '/' && url.searchParams.get('region') === 'all');
    await expect(page.locator('.reserve-header-back')).toHaveCount(0);
    expect(await page.evaluate(() => window.__reserveHeaderBackAnimations)).toEqual(['reserve-header-back-leave']);
    expect(await page.evaluate(() => window.__reserveHistoryMoves)).toEqual([-1]);
    await page.goForward();
    await expect(page.getByRole('heading', { name: '로그인', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: '이전 화면으로 돌아가기' })).toBeEnabled();
});

test('ordinary routes and the password return use the same content-only directions', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByText('아직 추천할 가게가 없어요.', { exact: true })).toBeVisible();
    const content = page.locator('.ant-layout-content');
    await page.locator('.reserve-header-inner').getByRole('link', { name: '로그인', exact: true }).click();
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByRole('heading', { name: '로그인', exact: true })).toBeVisible();
    await expectContentEntry(page, content.locator(':scope > div').first(), 'from-right');
    await expect(page.locator('.reserve-header-inner')).toHaveCSS('animation-name', 'none');

    await page.getByRole('button', { name: '이전 화면으로 돌아가기' }).click();
    await expect(page).toHaveURL(url => url.pathname === '/' && url.searchParams.get('region') === 'all');
    await expectContentEntry(page, page.locator('.reserve-discovery-home'), 'from-left', { cached: true });

    await page.goto('/login');
    await page.getByRole('button', { name: '비밀번호 찾기', exact: true }).click();
    await expect(page).toHaveURL(/\/forgot-password$/);
    await expect(page.getByRole('heading', { name: '비밀번호 찾기', exact: true })).toBeVisible();
    await expectContentEntry(page, content.locator(':scope > div').first(), 'from-right');
    await page.getByRole('link', { name: '로그인으로 돌아가기' }).click();
    await expect(page).toHaveURL(/\/login$/);
    await expectContentEntry(page, content.locator(':scope > div').first(), 'from-left', { cached: true });
});

test('top tab switch is immediate with reduced motion', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    await expect(page.locator('.reserve-boot-shell')).toHaveCount(0);
    await expect(page.locator('.ant-layout-content > .reserve-discovery-home')).toBeVisible();
    await page.getByRole('link', { name: '피드', exact: true }).click();
    await expect(page.getByText('피드를 준비하고 있어요.', { exact: true })).toBeVisible();
    await page.getByRole('link', { name: '웨이팅', exact: true }).click();
    await expect(page.locator('.reserve-explore-page[aria-label="웨이팅 가게"]')).toBeVisible();
    await expect(page.getByText('접수 가능한 가게가 없어요.', { exact: true })).toBeVisible();
    await page.getByRole('link', { name: '피드', exact: true }).click();
    await expect(page.getByText('피드를 준비하고 있어요.', { exact: true })).toBeVisible();
    const content = page.locator('.ant-layout-content');
    await expect(content).not.toHaveAttribute('data-skeleton-shown', 'true');
    await expect(content).not.toHaveClass(/reserve-route-entry--/);
    await expect(content).toHaveCSS('animation-name', 'none');
    await expect(page.locator('.reserve-feed-page')).toHaveCSS('animation-name', 'none');
    expect(await page.evaluate(() => window.__reservePageEntries)).toEqual([]);

    // 설정을 해제하면 이미 열린 탭은 그대로 두고 다음 이동부터 한 번씩 움직여요.
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await expect(content).toHaveCSS('animation-name', 'none');
    await page.getByRole('link', { name: '웨이팅', exact: true }).click();
    await expect(page.getByText('접수 가능한 가게가 없어요.', { exact: true })).toBeVisible();
    await expectContentEntry(page, content.locator(':scope > .reserve-page-container'), 'from-left', { cached: true });
    await page.getByRole('link', { name: '피드', exact: true }).click();
    await expect(page.getByText('피드를 준비하고 있어요.', { exact: true })).toBeVisible();
    await expectContentEntry(page, content.locator(':scope > .reserve-feed-page'), 'from-right', { cached: true });
    expect(await page.evaluate(() => window.__reservePageEntries.map(entry => entry.animationName)))
        .toEqual(['reserve-discovery-page-from-left', 'reserve-discovery-page-from-right']);
});

test('a slow lazy tab stays still through the visible skeleton and the resolved page', async ({ page }) => {
    let lazyModuleRequested = false;
    let releaseLazyModule;
    const lazyModuleGate = new Promise(resolve => {
        releaseLazyModule = resolve;
    });
    await page.route(/\/(?:src\/pages\/discovery\/Waiting\.jsx|assets\/Waiting-[\w-]+\.js)(?:\?.*)?$/, async route => {
        lazyModuleRequested = true;
        await lazyModuleGate;
        await route.continue();
    });
    await page.goto('/');
    const home = page.locator('.ant-layout-content > .reserve-discovery-home');
    const waitingTab = page.getByRole('link', { name: '웨이팅', exact: true });
    const skeleton = page.locator('.reserve-route-skeleton');
    await expect(page.locator('.reserve-boot-shell')).toHaveCount(0);
    await expect(home).toBeVisible();

    try {
        // Playwright의 click 완료 대기는 lazy import가 풀릴 때까지 밀릴 수 있다.
        // React Link의 이벤트만 동기적으로 dispatch해 fallback이 남아 있는 순간을 읽는다.
        await waitingTab.evaluate(link => link.click());
        await expect.poll(() => lazyModuleRequested).toBe(true);
        await expect(page).toHaveURL(url => url.pathname === '/waiting');
        await expect(waitingTab).toHaveAttribute('aria-current', 'page');
        await expect(home).toBeHidden();
        await expect(skeleton).toBeVisible();
        await expect(skeleton).toHaveCSS('animation-name', 'none');
        await expect(page.locator('.ant-layout-content')).toHaveAttribute('data-skeleton-shown', 'true');
    } finally {
        releaseLazyModule();
    }

    await expect(page.locator('.reserve-explore-page[aria-label="웨이팅 가게"]')).toBeVisible();
    await expect(page.getByText('접수 가능한 가게가 없어요.', { exact: true })).toBeVisible();
    await expect(page.locator('.ant-layout-content')).toHaveAttribute('data-skeleton-shown', 'true');
    await expectContentEntry(page, page.locator('.ant-layout-content > .reserve-page-container'), 'from-right');
});
