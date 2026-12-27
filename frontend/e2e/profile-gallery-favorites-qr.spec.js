import { expect, test } from '@playwright/test';
import process from 'node:process';
import { canonicalApiPath } from '../src/api/apiVersion.js';
import { expectChoiceSpacing } from './fixtures/choice-spacing.js';

const account = { id: 41, name: 'UI 검사 회원', email: 'ui-check@example.test', role: 'BUSINESS', termsAgreed: true, profileImageUrl: 'https://reserve-image.test/profile.svg' };
const store = {
    id: 81, publicId: '00000000-0000-4000-8000-000000000081', name: '관심 가게', category: '카페', description: '사진과 예약 안내 확인', ownerId: 41,
    mainImageUrl: 'https://reserve-image.test/first.svg', mainImageWidth: 800, mainImageHeight: 450,
    detailImageUrls: ['https://reserve-image.test/first.svg', 'https://reserve-image.test/second.svg'],
    bookingType: 'TIME', reservationSlotMinutes: 30, openTime: '09:00', closeTime: '18:00', rating: 4.5, reviewCount: 12,
    noShowDeposit: 10000, fullRefundDays: 3, partialRefundDays: 1, partialRefundRate: 50,
    bookingDeadlineHours: 1, paymentTimeoutMinutes: 10, maxCapacityPerSlot: 2,
};
const favorite = { id: 51, storeId: store.id, storePublicId: store.publicId, storeName: store.name, storeCategory: store.category, storeMainImageUrl: store.mainImageUrl, storeRating: store.rating, storeReviewCount: store.reviewCount };
const emptyPage = { content: [], page: { number: 0, totalElements: 0, totalPages: 0 } };
const ok = (route, data) => route.fulfill({ json: { success: true, data } });

async function mockUiApi(page, initialRead = {}, member = account) {
    const requests = { favorites: 0, writes: 0 };
    let releaseRefresh;
    const refreshGate = new Promise(resolve => { releaseRefresh = resolve; });
    await page.route('https://reserve-image.test/*.svg', route => route.fulfill({
        contentType: 'image/svg+xml',
        body: route.request().url().includes('profile')
            ? '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="360"><rect width="240" height="360" fill="white"/><circle cx="120" cy="180" r="90" fill="#3182f6"/><circle cx="90" cy="160" r="12" fill="white"/><circle cx="150" cy="160" r="12" fill="white"/></svg>'
            : `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="450"><rect width="800" height="450" fill="${route.request().url().includes('first') ? '#3182f6' : '#e5a73b'}"/></svg>`,
    }));
    // 조회와 쓰기 요청을 모두 가로채 실제 계정·즐겨찾기·입장 상태를 변경하지 않는다.
    await page.route('**/api/**', async route => {
        const path = canonicalApiPath(new URL(route.request().url()).pathname);
        if (!path.startsWith('/api/')) return route.continue();
        if (route.request().method() !== 'GET') {
            requests.writes += 1;
            return route.fulfill({ status: 409, json: { success: false, message: 'UI 검사는 데이터를 변경하지 않습니다.' } });
        }
        if (path === initialRead.path) {
            await initialRead.ready;
            if (initialRead.data) return ok(route, initialRead.data);
        }
        if (path === '/api/auth/session') return ok(route, { member, refreshPossible: false });
        if (path === '/api/member/me') return ok(route, member);
        if (path === '/api/feed/config') return ok(route, { enabled: true });
        if (path === '/api/feed/me/posts' || path === '/api/profiles/' + initialRead.data?.publicId + '/comments') return ok(route, emptyPage);
        if (path === '/api/favorites/my') {
            requests.favorites += 1;
            if (requests.favorites === 2) await refreshGate;
            return ok(route, [requests.favorites === 2 ? { ...favorite, storeName: '새 관심 가게' } : favorite]);
        }
        if (path.startsWith('/api/favorites/status/')) return ok(route, { isFavorite: true });
        if (path === '/api/stores/00000000-0000-4000-8000-000000000081') return ok(route, store);
        if (path === '/api/stores/my') return ok(route, [store]);
        if (path === '/api/chat/unread' || path === '/api/chat/my/unread') return ok(route, 0);
        if (path === '/api/chat/intro/support') return ok(route, { configured: false, displayName: 'RESERVE 고객지원', items: [] });
        if (path === '/api/chat/images/config') return ok(route, { enabled: false, maxBytes: 0 });
        if (path === '/api/chat/conversations' || path === '/api/chat/store-inbox' || path.startsWith('/api/reservations')) return ok(route, emptyPage);
        return ok(route, []);
    });
    return { requests, finishRefresh: () => releaseRefresh() };
}

async function theme(page, mode, colorScheme = 'light') {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await page.addInitScript(value => {
        localStorage.clear(); sessionStorage.clear();
        localStorage.setItem('reserve:theme', value);
    }, mode);
}

test('디자인 선택 칩은 좁은 카드에서도 아이콘과 짧은 글자 양옆에 여백을 남겨요', async ({ page }) => {
    const { requests } = await mockUiApi(page, { path: '/api/member/plan',
        data: { business: true, pro: true, registeredStores: 1, storeLimit: 3, publicBadgePreference: 'BOTH', publicBadgesVisible: true } });
    await theme(page, 'light');
    await page.goto('/my-page');
    const design = page.locator('.reserve-appearance-section');
    await expect(design.getByRole('radio')).toHaveCount(7);
    const shape = design.getByRole('radiogroup', { name: '모양' });
    const badges = page.getByRole('radiogroup', { name: '대표 배지' });
    await expect(badges.getByRole('radio')).toHaveCount(4);
    await expect(shape.locator('svg')).toHaveCount(3);
    await page.evaluate(() => document.fonts.ready);
    for (const width of [320, 390, 398, 768, 1280]) {
        await page.setViewportSize({ width, height: 860 });
        for (const name of ['모양', '표면 스타일', '모달 등장 효과']) {
            const group = design.getByRole('radiogroup', { name });
            await expect(group).toHaveCSS('column-gap', '8px');
            await expectChoiceSpacing(group.getByRole('radio'), name === '모양' && (width === 320 || width === 768) ? 11 : 15);
        }
        await expectChoiceSpacing(badges.getByRole('radio'), 9);
        await expect.poll(() => design.evaluate(card => card.scrollWidth <= card.clientWidth + 1)).toBe(true);
    }
    await shape.getByRole('radio', { name: '다크' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expectChoiceSpacing(shape.getByRole('radio'), 15);
    expect(requests.writes).toBe(0);
});

test('내 프로필은 조회 후 허용된 다섯 탭을 호버에도 유지하고 선택한 탭만 강조해요', async ({ page }) => {
    const profile = Promise.withResolvers();
    const { requests } = await mockUiApi(page, {
        path: '/api/feed/me/profile', ready: profile.promise,
        data: { publicId: '00000000-0000-4000-8000-000000000041', nickname: '내 프로필', mine: true,
            visibility: 'PUBLIC', activityAccess: { comments: true, stores: true } },
    });
    await theme(page, 'light');
    await page.setViewportSize({ width: 320, height: 800 });
    await page.goto('/profile');
    const tabs = page.locator('.reserve-profile-tabs');
    const buttons = tabs.getByRole('tab');
    const comments = tabs.getByRole('tab', { name: '댓글' });
    const labels = ['게시물', '댓글', '가게', '리뷰', '찜'];
    const bio = page.locator('.reserve-feed-profile p');
    let position;
    try {
        await expect(page.getByRole('button', { name: '프로필 수정' })).toBeVisible();
        await expect(bio.locator('.reserve-skeleton-text')).toBeVisible();
        await expect(tabs.locator('.reserve-skeleton-block')).toHaveCount(1);
        await expect(buttons).toHaveCount(0);
        await page.evaluate(() => document.fonts.ready);
        position = await bio.evaluate(el => el.offsetTop);
    } finally {
        profile.resolve();
    }
    await expect(comments).toBeEnabled();
    await expect(bio).toHaveText('소개가 없어요.');
    expect(await bio.evaluate(el => el.offsetTop)).toBe(position);
    await expect(buttons).toHaveText(labels);
    await expectChoiceSpacing(tabs.locator('.ant-tabs-tab'), 8);
    for (const tab of await tabs.locator('.ant-tabs-tab').all()) await expect(tab).toBeInViewport({ ratio: 0.99 });
    await comments.click();
    await expect(page.getByText('공개한 댓글이 없어요.')).toBeVisible();
    await expect(comments).toHaveAttribute('aria-selected', 'true');
    await page.setViewportSize({ width: 1280, height: 800 });
    await comments.hover();
    await expect(buttons).toHaveText(labels);
    await expectChoiceSpacing(tabs.locator('.ant-tabs-tab'), 15);
    await expect(comments).toHaveCSS('color', 'rgb(255, 255, 255)');
    await expect(tabs.locator('.ant-tabs-tab-active')).toHaveCSS('border-top-color', 'rgba(0, 0, 0, 0)');
    expect(requests.writes).toBe(0);
});

test('네 개의 편집 탭은 더보기가 사라져도 프로필 아이콘과 글자 양옆에 여백을 남겨요', async ({ page }) => {
    const { requests } = await mockUiApi(page, {}, { ...account, role: 'ADMIN' });
    await page.addInitScript(() => localStorage.setItem('reserve:font', 'system'));
    await page.setViewportSize({ width: 320, height: 800 });
    await page.goto('/my-page');
    const card = page.getByRole('region', { name: '내 정보 수정' });
    const more = card.getByRole('button', { name: '편집 탭 더보기' });
    const tabs = card.locator('.ant-tabs-tab');
    await expect(page.locator('html')).toHaveAttribute('data-font', 'system');
    await expect(tabs).toHaveText(['이름', '프로필', '위치', '설정']);
    await expect(more).toBeVisible();
    await expectChoiceSpacing(tabs, 8);
    for (const width of [390, 374, 389, 768]) {
        await page.setViewportSize({ width, height: 800 });
        // 고정 스크롤바가 있는 PC에서는 같은 창 너비여도 카드에 들어가는 탭 수가 달라요.
        const fits = width !== 374 || await card.locator('.reserve-member-edit-tabs').evaluate(el => el.clientWidth >= 300);
        if (fits) await expect(more).toBeHidden();
        else await expect(more).toBeVisible();
        await expectChoiceSpacing(tabs, width === 768 ? 14 : 8);
        await expect(tabs.nth(fits ? 3 : 2)).toBeInViewport({ ratio: 0.99 });
    }
    // 두 열이 한 열로 다시 그려지기 전에도 편집 카드가 접히지 않아야 해요.
    const widths = await page.evaluateHandle(() => {
        const values = [];
        window.addEventListener('resize', () => {
            values.push(document.querySelector('.reserve-member-edit-tabs')?.clientWidth ?? 0);
        }, { capture: true, once: true });
        return values;
    });
    await page.setViewportSize({ width: 320, height: 800 });
    await expect.poll(() => widths.evaluate(values => values[0])).toBeGreaterThanOrEqual(240);
    await widths.dispose();
    await expect(more).toBeVisible();
    await expectChoiceSpacing(tabs, 8);
    expect(requests.writes).toBe(0);
});

test('내 정보 수정은 아이콘과 글자를 나란히 두고 좁은 화면에서 더보기로 다른 탭을 열어요', async ({ page }, testInfo) => {
    const { requests } = await mockUiApi(page);
    await theme(page, 'light');
    await page.setViewportSize({ width: 320, height: 800 });
    await page.goto('/my-page');
    const card = page.getByRole('region', { name: '내 정보 수정' });
    const more = card.getByRole('button', { name: '편집 탭 더보기' });
    const active = card.getByRole('tab', { selected: true });
    const visibleTabs = () => card.locator('.ant-tabs-nav-wrap').evaluate(wrap => {
        const bounds = wrap.getBoundingClientRect();
        return [...wrap.querySelectorAll('.ant-tabs-tab')].map(tab => {
            const box = tab.getBoundingClientRect();
            if (box.right <= bounds.left + 1 || box.left >= bounds.right - 1) return null;
            return box.left >= bounds.left - 1 && box.right <= bounds.right + 1 ? tab.textContent.trim() : '잘림';
        }).filter(Boolean);
    });
    await expect(active).toHaveText('이름');
    await expect(more).toBeVisible();
    await expect.poll(visibleTabs).toEqual(['이름', '프로필', '위치']);
    await expect(card.locator('.reserve-member-edit-label svg')).toHaveCount(5);
    await expectChoiceSpacing(card.locator('.ant-tabs-tab'), 8);
    await expect(active.locator('.reserve-member-edit-label')).toHaveCSS('flex-direction', 'row');
    if (testInfo.project.use.hasTouch) await more.tap();
    else await more.hover();
    const business = page.getByRole('option', { name: '사업자', exact: true });
    await expect(business.locator('svg')).toBeVisible();
    await expect(business).toBeInViewport({ ratio: 0.99 });
    // 포털 자동 스크롤을 피하고 팝업이 멈춘 뒤 실제로 누를 수 있는 중앙을 확인해요.
    await expect.poll(() => business.evaluate(item => {
        const { x, y, width, height } = item.getBoundingClientRect();
        const popup = item.closest('.ant-tabs-dropdown');
        return !popup.getAnimations().length && item.contains(document.elementFromPoint(x + width / 2, y + height / 2));
    })).toBe(true);
    const { x, y, width, height } = await business.boundingBox();
    if (testInfo.project.use.hasTouch) await page.touchscreen.tap(x + width / 2, y + height / 2);
    else await page.mouse.click(x + width / 2, y + height / 2);
    await expect(page).toHaveURL(/\/my-page\?tab=business/);
    await expect(card.getByRole('tabpanel')).toContainText('파트너 사장님으로 활동 중이에요');
    await expect(active).toHaveText('사업자');
    await expect(active).toBeInViewport({ ratio: 0.99 });
    await expect(more).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('.ant-tabs-dropdown:visible')).toHaveCount(0);
    await expect.poll(visibleTabs).toEqual(['위치', '설정', '사업자']);
    await page.setViewportSize({ width: 768, height: 800 });
    await expect.poll(visibleTabs).toEqual(['프로필', '위치', '설정', '사업자']);
    await expectChoiceSpacing(card.locator('.ant-tabs-tab'), 8);
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(more).toBeHidden();
    await expectChoiceSpacing(card.locator('.ant-tabs-tab'), 15);
    await expect(active).toHaveText('사업자');
    expect(requests.writes).toBe(0);
});

test('리퀴드 글래스는 입력과 버튼의 크기와 카드 표면을 유지하고 기본 스타일로 돌아와요', { tag: '@release-smoke' }, async ({ page }) => {
    const { requests } = await mockUiApi(page);
    const preview = process.env.RESERVE_E2E_DIST !== 'true';
    const controls = Promise.withResolvers();
    // 개발용 렌더러가 준비되기 전의 공통 메뉴와 준비된 뒤의 메뉴를 차례로 검증한다.
    if (preview) {
        await page.route('**/src/components/member/myPageGlassControls.jsx*', async route => {
            await controls.promise;
            await route.continue();
        });
    }
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto('/my-page');
    const mode = page.getByRole('radiogroup', { name: '표면 스타일' });
    const icon = page.getByRole('link', { name: '통합 검색', exact: true });
    const card = page.locator('.reserve-settings-card').filter({ hasText: '내 정보 수정' });
    await expect(card).toBeVisible();
    const style = element => {
        const { backgroundImage, boxShadow, borderRadius } = getComputedStyle(element);
        return { backgroundImage, boxShadow, borderRadius };
    };
    const input = card.getByPlaceholder('새 이름');
    const save = card.getByRole('button', { name: '저장', exact: true });
    const sizes = () => Promise.all([input, save].map(item => item.evaluate(element =>
        [element.offsetWidth, element.offsetHeight])));
    const original = [await card.evaluate(style), await input.evaluate(style), await save.evaluate(style)];
    const dimensions = await sizes();
    await mode.getByRole('radio', { name: '리퀴드 글래스' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-surface', 'glass');
    await expect.poll(() => icon.evaluate(element => {
        const box = element.getBoundingClientRect();
        const face = getComputedStyle(element, '::before');
        return { width: box.width, height: box.height, inner: [face.width, face.height], radius: face.borderRadius,
            reflected: face.backgroundImage.includes('gradient') && Number(face.opacity) >= 0.8 };
    })).toEqual({ width: 44, height: 44, inner: ['32px', '32px'], radius: '50%', reflected: true });
    expect(await card.evaluate(style)).toEqual(original[0]);
    await expect(input).toHaveCSS('background-image', /gradient/);
    await expect(input).toHaveCSS('border-radius', '999px');
    await expect(save).toHaveCSS('border-radius', '999px');
    expect(await sizes()).toEqual(dimensions);
    await input.focus();
    await expect(input).toHaveCSS('box-shadow', /2px inset|inset .*2px/);

    const accent = page.getByRole('combobox', { name: '포인트 색' });
    await expect(accent).toBeVisible();
    await page.evaluate(() => {
        document.addEventListener('animationstart', event => {
            if (event.animationName === 'reserve-glass-select-in' && event.target.matches('.ant-select-dropdown')) {
                event.target.dataset.testOpened = 'true';
            }
        });
    });
    await accent.click();
    const choices = page.locator('.ant-select-dropdown:visible');
    await expect(choices).toHaveAttribute('data-test-opened', 'true');
    await expect(choices).toHaveCSS('border-radius', '20px');
    await expect(page.locator('.reserve-appearance-section .ant-select').last()).toHaveCSS('background-image', /gradient/);
    await page.keyboard.press('Escape');
    await expect(choices).toHaveCount(0);
    await expect(accent).toBeFocused();
    if (preview) {
        controls.resolve();
        await accent.blur();
        await expect(accent).toHaveAttribute('data-glass-host');
        await accent.click();
        const popup = page.locator('[data-glass-popup]:visible');
        await expect(popup.getByRole('option')).toHaveCount(5);
        await expect(accent).toHaveAttribute('aria-expanded', 'true');
        await page.keyboard.press('Escape');
        await expect(popup).toHaveCount(0);
        await expect(accent).toBeFocused();
    }
    await mode.getByRole('radio', { name: '기본', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('data-surface', 'standard');
    await expect.poll(async () => [await card.evaluate(style), await input.evaluate(style), await save.evaluate(style)]).toEqual(original);
    expect(await icon.evaluate(element => getComputedStyle(element, '::before').backgroundImage)).toBe('none');
    expect(requests.writes).toBe(0);
});

test('chat settings reuse the exact account profile crop and image request policy', async ({ page }, testInfo) => {
    const { requests } = await mockUiApi(page);
    await theme(page, 'dark');
    await page.goto('/my-page');
    const accountImage = page.getByRole('main').getByRole('img', { name: '프로필', exact: true });
    await expect(accountImage).toHaveJSProperty('naturalHeight', 360);
    const geometry = element => {
        const frame = element.parentElement.getBoundingClientRect();
        const box = element.getBoundingClientRect();
        const styles = getComputedStyle(element);
        return {
            source: element.src, fit: styles.objectFit, position: styles.objectPosition,
            left: (box.left - frame.left) / frame.width, top: (box.top - frame.top) / frame.height,
            width: box.width / frame.width, height: box.height / frame.height,
            radius: getComputedStyle(element.parentElement).borderRadius,
        };
    };
    const accountGeometry = await accountImage.evaluate(geometry);
    await page.screenshot({ path: testInfo.outputPath('account-profile.png') });
    await page.goto('/messages');
    await page.getByRole('navigation', { name: '메신저 화면', exact: true }).getByRole('button', { name: '설정', exact: true }).click();
    const settingsImage = page.locator('.reserve-messenger-settings-avatar img');
    await expect(settingsImage).toHaveJSProperty('naturalHeight', 360);
    expect(await settingsImage.evaluate(geometry)).toEqual(accountGeometry);
    await expect(settingsImage).toHaveAttribute('referrerpolicy', 'no-referrer');
    await expect(settingsImage).toHaveAttribute('draggable', 'false');
    await page.screenshot({ path: testInfo.outputPath('chat-profile.png') });
    expect(requests.writes).toBe(0);
});

for (const [mode, scheme] of [['light', 'dark'], ['dark', 'light'], ['system', 'light'], ['system', 'dark']]) {
    test(`photo indicators stay fully white in ${mode}/${scheme}, before and after changing the photo`, async ({ page }) => {
        const { requests } = await mockUiApi(page);
        await theme(page, mode, scheme);
        await page.goto('/store/00000000-0000-4000-8000-000000000081');
        await expect(page.locator('.reserve-store-gallery img').first()).toHaveJSProperty('naturalWidth', 800);
        await expect(page.locator('html')).toHaveAttribute('data-theme', mode === 'system' ? scheme : mode);
        const gallery = page.locator('.reserve-store-gallery');
        const indicators = gallery.locator('.slick-dots');
        await gallery.focus();
        for (let step = 0; step < 2; step += 1) {
            const active = indicators.locator('li.slick-active');
            await expect(active.locator('button')).toHaveAttribute('aria-label', `사진 ${step + 1} 보기`);
            await expect(active.locator('button')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
            await expect(active.locator('button')).toHaveCSS('height', '6px');
            await expect.poll(() => active.evaluate(element => getComputedStyle(element, '::after').display)).toBe('none');
            await expect(active.locator('button')).toHaveCSS('border-radius', '999px');
            if (step === 0) {
                await page.keyboard.press('ArrowRight');
                await expect(gallery).toHaveAttribute('data-photo-dots-visible', '');
            }
        }
        expect(requests.writes).toBe(0);
    });
}

test('favorites switch layouts without refetching and retain cached rows and view during refresh', async ({ page }) => {
    const mock = await mockUiApi(page);
    await theme(page, 'dark');
    await page.goto('/my-favorites?view=cards&utm_source=yes');
    await expect(page.locator('.rsv-fav-grid .reserve-store-card-shell')).toHaveCount(1);
    const toggle = page.getByRole('button', { name: '목록형 보기로 전환' });
    await toggle.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('.reserve-store-list-rows .reserve-store-list-row')).toHaveCount(1);
    await expect(page.getByRole('link', { name: '관심 가게 상세 보기', exact: true })).toHaveAttribute('href', '/store/00000000-0000-4000-8000-000000000081');
    await expect.poll(() => Object.fromEntries(new URL(page.url()).searchParams))
        .toEqual({ view: 'list', utm_source: 'yes', tab: 'favorites', kind: 'all' });
    expect(mock.requests.favorites).toBe(1);
    await expect(page.getByRole('button', { name: '사진형 보기로 전환' })).toBeFocused();
    await page.keyboard.press('Space');
    await expect(page.locator('.rsv-fav-grid .reserve-store-card-shell')).toHaveCount(1);
    await page.goBack();
    await expect(page.locator('.reserve-store-list-rows .reserve-store-list-row')).toHaveCount(1);
    expect(mock.requests.favorites).toBe(1);
    const row = page.locator('.reserve-store-list-rows .reserve-store-list-row');
    const retainedRow = await row.elementHandle();
    const container = page.getByRole('region', { name: '찜', exact: true });
    const refresh = page.getByRole('button', { name: '새로고침', exact: true });
    await refresh.click();
    await expect.poll(() => mock.requests.favorites).toBe(2);
    await expect(container).toHaveAttribute('aria-busy', 'true');
    await expect(refresh).toHaveAttribute('aria-busy', 'true');
    await expect(refresh).toBeDisabled();
    await expect(row).toHaveCount(1);
    expect(await row.evaluate((current, original) => current === original, retainedRow)).toBe(true);
    await expect(page.locator('.reserve-store-list-row-skeleton')).toHaveCount(0);
    await expect(page.getByRole('link', { name: '관심 가게 상세 보기', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: '사진형 보기로 전환' })).toBeEnabled();
    await expect.poll(() => Object.fromEntries(new URL(page.url()).searchParams))
        .toEqual({ view: 'list', utm_source: 'yes', tab: 'favorites', kind: 'all' });
    mock.finishRefresh();
    await expect(container).toHaveAttribute('aria-busy', 'false');
    await expect(refresh).not.toHaveAttribute('aria-busy', 'true');
    await expect(page.getByRole('link', { name: '새 관심 가게 상세 보기', exact: true })).toBeVisible();
    expect(await row.evaluate((current, original) => current === original, retainedRow)).toBe(true);
    await expect(page.getByRole('button', { name: '사진형 보기로 전환' })).toBeEnabled();
    expect(mock.requests.writes).toBe(0);
});

test('프로필 전체 좋아요의 두 제목과 빈 목록은 찜 탭 여백을 유지해요', async ({ page }) => {
    const { requests } = await mockUiApi(page);
    await page.route('**/api/feed/interactions/config', route => ok(route, { enabled: true, newsEnabled: true }));
    await page.route('**/api/feed/me/likes**', route => ok(route, emptyPage));
    await page.route('**/api/favorites/my', route => ok(route, []));
    await page.goto('/profile?tab=favorites&kind=all&view=cards');
    const favorites = page.getByRole('region', { name: '찜', exact: true });
    await expect(favorites.getByText('아직 즐겨찾기한 가게가 없어요.', { exact: true })).toBeVisible();
    await expect(favorites.getByText('좋아요한 내용이 없어요.', { exact: true })).toBeVisible();
    const tabs = await page.locator('.reserve-profile-tabs').boundingBox();
    const headings = favorites.getByRole('heading', { level: 2 });
    await expect(headings).toHaveText(['가게', '게시물 · 가게 소식 · 댓글']);
    const emptyStates = favorites.locator('.reserve-data-state--compact');
    await expect(emptyStates).toHaveCount(2);
    for (const target of [favorites.locator('.reserve-filter-toolbar'), ...await headings.all(), ...await emptyStates.all()]) {
        const box = await target.boundingBox();
        expect(box.x).toBeCloseTo(tabs.x, 0);
        expect(box.width).toBeCloseTo(tabs.width, 0);
    }
    expect(requests.writes).toBe(0);
});

test('an empty favorites cache shows only the refresh error and can recover without changing the view', async ({ page }, testInfo) => {
    const { requests } = await mockUiApi(page);
    let reads = 0;
    let recovering = false;
    let releaseRefresh;
    const refreshGate = new Promise(resolve => { releaseRefresh = resolve; });
    await page.route(/\/api\/favorites\/my(?:\?|$)/, async route => {
        reads += 1;
        if (reads === 1 || recovering) return ok(route, []);
        await refreshGate;
        return route.fulfill({ status: 503, json: { success: false, message: 'fixture backend unavailable' } });
    });
    await theme(page, 'light');
    await page.goto('/my-favorites?view=list&utm_source=error-check');
    const empty = page.getByText('아직 즐겨찾기한 가게가 없어요.', { exact: true });
    await expect(empty).toBeVisible();
    const container = page.getByRole('region', { name: '찜', exact: true });
    const tabs = await page.locator('.reserve-profile-tabs').boundingBox();
    const favorites = await container.boundingBox();
    expect(favorites.x).toBeCloseTo(tabs.x, 0);
    expect(favorites.width).toBeCloseTo(tabs.width, 0);
    await page.getByRole('button', { name: '새로고침', exact: true }).click();
    try {
        await expect(container).toHaveAttribute('aria-busy', 'true');
    } finally {
        releaseRefresh();
    }
    const section = page.getByRole('region', { name: '좋아요한 가게', exact: true });
    const error = section.getByRole('alert');
    await expect(error).toHaveCount(1);
    await expect(error).toContainText('서버에서 즐겨찾기 목록을 처리하지 못했어요. 잠시 후 다시 시도해주세요.');
    await expect(error).toHaveClass(/reserve-data-state--compact/);
    const notice = await error.boundingBox();
    expect(notice.x).toBeGreaterThanOrEqual(favorites.x - 1);
    expect(notice.x + notice.width).toBeLessThanOrEqual(favorites.x + favorites.width + 1);
    await expect(section.locator('.reserve-data-state')).toHaveCount(1);
    await expect(empty).toHaveCount(0);
    await expect(page.getByText('마음에 드는 가게를 즐겨찾기에 추가해보세요.', { exact: true })).toHaveCount(0);
    await expect(section.locator('.reserve-skeleton-block')).toHaveCount(0);
    await expect(page.getByRole('button', { name: '사진형 보기로 전환' })).toBeEnabled();
    await expect(container).toHaveAttribute('aria-busy', 'false');
    await expect.poll(() => Object.fromEntries(new URL(page.url()).searchParams))
        .toEqual({ view: 'list', utm_source: 'error-check', tab: 'favorites', kind: 'all' });
    await page.screenshot({ path: testInfo.outputPath('favorites-empty-refresh-error.png') });
    recovering = true;
    await error.getByRole('button', { name: '다시 불러오기', exact: true }).click();
    await expect(empty).toBeVisible();
    await expect(error).toHaveCount(0);
    await expect(container).toHaveAttribute('aria-busy', 'false');
    await expect.poll(() => Object.fromEntries(new URL(page.url()).searchParams))
        .toEqual({ view: 'list', utm_source: 'error-check', tab: 'favorites', kind: 'all' });
    expect(requests.writes).toBe(0);
});

for (const [label, path, menu, destination] of [
    ['favorites', '/api/favorites/my', '프로필', '/profile'],
    ['owned stores', '/api/stores/my', '내 가게', '/my-stores'],
    ['reservations', '/api/reservations/my/page', '내 예약 확인', '/my-reservations'],
]) {
    test(`three-second ${label} loading keeps its geometry through one parent entry during SPA navigation`, async ({ page }) => {
        test.setTimeout(60_000);
        let releaseRead;
        const ready = new Promise(resolve => { releaseRead = resolve; });
        const { requests } = await mockUiApi(page, { path, ready });
        await theme(page, 'light');
        await page.emulateMedia({ reducedMotion: 'no-preference' });
        await page.goto('/store/00000000-0000-4000-8000-000000000081');
        await expect(page.locator('.reserve-store-gallery img').first()).toHaveJSProperty('naturalWidth', 800);
        await page.getByRole('button', { name: '내 계정 메뉴 열기', exact: true }).click();
        const loadingSelector = label === 'favorites' ? 'section[aria-label="찜"] .reserve-skeleton-block' : '.reserve-skeleton-block';
        await page.evaluate(({ targetPath, loadingSelector }) => {
            window.__loadingFrames = [];
            window.__loadingPageEntries = [];
            document.addEventListener('animationstart', event => {
                if (location.pathname === targetPath && event.target.matches('.ant-layout-content')
                    && event.animationName.startsWith('reserve-discovery-page-from-')) window.__loadingPageEntries.push(event.animationName);
            });
            const sample = () => {
                const root = location.pathname === targetPath
                    ? Array.from(document.querySelectorAll('.ant-layout-content > .reserve-page-container:not(.reserve-route-skeleton)'))
                        .find(element => element.getBoundingClientRect().width > 0)
                    : null;
                if (root?.querySelector(loadingSelector)) {
                    const box = root.getBoundingClientRect();
                    const parentBox = root.closest('.ant-layout-content').getBoundingClientRect();
                    const styles = getComputedStyle(root);
                    window.__loadingFrames.push({ x: box.x - parentBox.x, y: box.y - parentBox.y, animation: styles.animationName, transform: styles.transform });
                }
                window.__loadingRaf = requestAnimationFrame(sample);
            };
            window.__loadingRaf = requestAnimationFrame(sample);
        }, { targetPath: destination, loadingSelector });
        try {
            await page.getByRole('menuitem', { name: new RegExp(menu) }).click();
            if (label === 'favorites') await page.getByRole('tab', { name: '찜', exact: true }).click();
            const root = page.locator('.ant-layout-content > .reserve-page-container:not(.reserve-route-skeleton)');
            await expect(root.locator(loadingSelector).first()).toBeVisible();
            // API 응답을 보류해 골격 화면을 3초 동안 관찰한다.
            await page.waitForTimeout(3_000);
            const frames = await page.evaluate(() => {
                cancelAnimationFrame(window.__loadingRaf);
                return window.__loadingFrames;
            });
            expect(frames.length).toBeGreaterThan(20);
            expect(frames.every(frame => frame.animation === 'none' && frame.transform === 'none'), JSON.stringify(frames.slice(0, 16))).toBe(true);
            expect(Math.max(...frames.map(frame => frame.x)) - Math.min(...frames.map(frame => frame.x))).toBeLessThan(0.25);
            expect(Math.max(...frames.map(frame => frame.y)) - Math.min(...frames.map(frame => frame.y))).toBeLessThan(0.25);
        } finally {
            releaseRead();
            if (!page.isClosed()) await page.evaluate(() => cancelAnimationFrame(window.__loadingRaf));
        }
        await expect(page.locator('.ant-layout-content .reserve-skeleton-block')).toHaveCount(0);
        const entries = await page.evaluate(() => window.__loadingPageEntries);
        expect(entries).toHaveLength(1);
        expect(entries[0]).toMatch(/^reserve-discovery-page-from-(?:right|left)$/);
        expect(requests.writes).toBe(0);
    });
}

test('normal photo corners and hover covers stay clipped during both directions and the infinite seam', async ({ page }) => {
    test.setTimeout(60_000);
    const { requests } = await mockUiApi(page);
    await theme(page, 'dark');
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto('/store/00000000-0000-4000-8000-000000000081');
    const gallery = page.locator('.reserve-store-gallery');
    await expect(gallery.locator('img').first()).toHaveJSProperty('naturalWidth', 800);
    await gallery.hover();
    const indicators = gallery.locator('.slick-dots');
    for (const [step, index] of [1, 0, 1, 'autoplay'].entries()) {
        const observation = gallery.evaluate(element => new Promise(resolve => {
            const track = element.querySelector('.slick-track');
            const inspect = () => {
                const moving = track.getAnimations().filter(animation => animation.playState === 'running' && animation.currentTime > 120);
                if (!moving.length) return requestAnimationFrame(inspect);
                moving.forEach(animation => animation.pause());
                const bounds = element.getBoundingClientRect();
                resolve(Array.from(element.querySelectorAll('.ant-image')).map(slide => {
                    const box = slide.getBoundingClientRect();
                    return {
                        clip: getComputedStyle(slide).clipPath, radius: getComputedStyle(slide).borderRadius,
                        visible: box.right > bounds.left + 2 && box.left < bounds.right - 2,
                    };
                }));
            };
            requestAnimationFrame(inspect);
        }));
        if (index === 'autoplay') await page.mouse.move(0, 0);
        else await indicators.locator('li button').nth(index).evaluate(button => button.click());
        // 실제 CSS 전환을 멈춰 중간 프레임을 측정한다.

        const frame = await observation;
        expect(frame.length).toBeGreaterThan(2);
        expect(frame.filter(slide => slide.visible).length).toBeGreaterThanOrEqual(2);
        expect(frame.every(slide => slide.clip === 'inset(0px round 16px)' && slide.radius === '16px')).toBe(true);
        await gallery.screenshot({ path: test.info().outputPath(`gallery-seam-${step}.png`) });
        await gallery.evaluate(element => element.querySelector('.slick-track').getAnimations().forEach(animation => animation.play()));
        await expect.poll(() => indicators.locator('li').evaluateAll(items => items.findIndex(item => item.classList.contains('slick-active')))).toBe(index === 'autoplay' ? 0 : index);
        await expect.poll(() => gallery.locator('.slick-track').evaluate(element => element.getAnimations().filter(animation => animation.playState === 'running').length)).toBe(0);
    }
    await gallery.locator('.slick-current .ant-image').click();
    const preview = page.locator('.ant-image-preview');
    await expect(preview).toBeVisible();
    await expect(preview.locator('.ant-image-preview-img')).toHaveCSS('clip-path', 'none');
    expect(requests.writes).toBe(0);
});

for (const motion of ['no-preference', 'reduce']) {
test(`QR sheet content stays unboxed and mock scanning stops and closes with ${motion} motion`, async ({ page }) => {
    const { requests } = await mockUiApi(page);
    // 개발용 스캐너만 대체하며 실제 카메라나 QR 해독은 사용하지 않는다.
    await page.route('**/node_modules/.vite/deps/html5-qrcode.js*', route => route.fulfill({
        contentType: 'application/javascript',
        body: `export class Html5Qrcode {
            constructor(id) { this.id = id; }
            async start(_camera, _config, _success, noCode) {
                const container = document.getElementById(this.id);
                const video = document.createElement('video');
                Object.defineProperties(video, { videoWidth: { value: 1280 }, videoHeight: { value: 720 } });
                video.style.cssText = 'width:100%;height:100%;background:#23262b';
                container.replaceChildren(video);
                this.ticks = setInterval(noCode, 100);
            }
            async stop() { clearInterval(this.ticks); document.getElementById(this.id)?.replaceChildren(); }
            pause() {} resume() {}
        }`,
    }));
    await theme(page, 'dark');
    await page.emulateMedia({ reducedMotion: motion });
    await page.addInitScript(() => {
        window.__cameraRequests = 0;
        navigator.mediaDevices.getUserMedia = () => {
            window.__cameraRequests += 1;
            return Promise.reject(new Error('UI tests cannot access a real camera'));
        };
    });
    await page.goto('/business?tab=qr-checkin');
    const sheet = page.getByRole('dialog', { name: 'QR 체크인', exact: true });
    await expect(sheet).toBeVisible();
    const start = sheet.getByRole('button', { name: 'QR 스캔 시작', exact: true });
    await expect(start).toBeEnabled();
    const content = sheet.locator('.reserve-qr-scanner > div');
    await expect(content).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(content).toHaveCSS('border-radius', '0px');
    await expect(content).toHaveCSS('box-shadow', 'none');
    await start.click();
    const waiting = sheet.getByText('스캔 대기 중…', { exact: true });
    await expect(waiting).toBeVisible();
    await expect(waiting.locator('..')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(sheet.locator('.reserve-qr-scanning-dot')).toHaveCSS('background-color', 'rgb(50, 211, 101)');
    await sheet.getByRole('button', { name: '스캔 중지', exact: true }).click();
    await expect(start).toBeEnabled();
    await sheet.getByRole('button', { name: '닫기', exact: true }).filter({ hasText: /^닫기$/ }).click();
    await expect(sheet).toBeHidden();
    expect(await page.evaluate(() => window.__cameraRequests)).toBe(0);
    expect(requests.writes).toBe(0);
});
}
