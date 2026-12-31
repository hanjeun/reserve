import process from 'node:process';
import { test as base, expect } from './fixtures/releaseTest.js';
import { collectBrowserDiagnostics } from './fixtures/browser-diagnostics.js';
import { canonicalApiPath } from '../src/api/apiVersion.js';

const introduction = process.env.RESERVE_MARKETING_PREVIEW_URL;
const member = { id: 81, name: '예약 확인', email: 'test@example.test', role: 'BUSINESS', termsAgreed: true };
const store = { id: 82, name: '예약 시연', publicId: '00000000-0000-4000-8000-000000000082' };
const reservations = Array.from({ length: 12 }, (_, index) => ({
    id: index + 1, storeId: store.id, storePublicId: store.publicId, storeName: store.name,
    reservationCode: 'DEMO-' + (index + 1), memberName: member.name, guestCount: 1,
    reservationDate: '2031-01-20', reservationTime: '12:00', status: 'PENDING', depositAmount: 0, depositPaid: false,
}));
const localOrigin = value => {
    const url = new URL(value);
    expect(['localhost', '127.0.0.1', '[::1]']).toContain(url.hostname);
    return url.origin;
};
const test = base.extend({
    flow: async ({ page, baseURL, browserName }, run) => {
        const origin = localOrigin(baseURL);
        const apiOrigins = [];
        const flow = { signedIn: false, issued: 0, exchanges: 0, expired: false, approved: false, lists: 0 };
        const diagnostics = await collectBrowserDiagnostics(page, {
            origin, apiOrigins, captureIssues: browserName === 'chromium',
            expectedHttp: (method, path, status) => method === 'POST' && status === 410
                && canonicalApiPath(path) === '/api/auth/qr-login/exchange' && flow.expired,
        });
        const context = page.context();
        await context.routeWebSocket(url => url.host !== new URL(origin).host, socket => socket.close());
        await context.route(url => url.pathname.startsWith('/api/') || url.origin !== origin, async route => {
            const request = route.request();
            const url = new URL(request.url());
            const path = canonicalApiPath(url.pathname);
            if (!path.startsWith('/api/')) return route.abort();
            if (!apiOrigins.includes(url.origin)) apiOrigins.push(url.origin);
            const ok = data => route.fulfill({ json: { success: true, data } });
            if (request.resourceType() === 'eventsource') return route.fulfill({ contentType: 'text/event-stream', body: 'retry: 60000\n\n' });
            if (path === '/api/auth/session') return ok({ member: flow.signedIn ? member : null, refreshPossible: false });
            if (path === '/api/member/me') return ok(flow.signedIn ? member : null);
            if (path === '/api/auth/login-policy') return ok({ qrLoginEnabled: true });
            if (path === '/api/auth/qr-login/requests') {
                flow.issued += 1;
                flow.id = '00000000-0000-4000-8000-' + String(flow.issued).padStart(12, '0');
                return ok({ id: flow.id, code: String(flow.issued).padStart(6, '0'), expiresIn: 120, interval: 5 });
            }
            if (path === '/api/auth/qr-login/exchange') {
                flow.exchanges += 1;
                expect(request.postDataJSON()).toEqual({ id: flow.id });
                if (flow.expired) return route.fulfill({ status: 410, json: { success: false, message: '만료된 QR이에요.' } });
                if (!flow.approved) return ok({ state: 'PENDING' });
                flow.signedIn = true;
                return ok({ state: 'COMPLETE', member });
            }
            if (path === '/api/stores/my') return ok([store]);
            if (path === '/api/reservations/my/page' || path === '/api/reservations/store') {
                flow.lists += 1;
                return ok({ content: reservations, page: { number: 0, size: 15, totalElements: reservations.length, totalPages: 1 } });
            }
            return ok(path.endsWith('/unread') ? 0 : []);
        });
        await run(flow);
        await diagnostics.stop();
        expect(diagnostics.read().filter(entry => entry.kind !== 'request-cancelled')).toEqual([]);
    },
});
test.use({ serviceWorkers: 'block', screenshot: 'off', trace: 'off', video: 'off' });

async function openQr(page) {
    await page.clock.install();
    await page.goto('/my-reservations');
    await page.getByRole('button', { name: 'QR로 로그인', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'QR로 로그인' });
    await expect(dialog.getByRole('timer')).toBeVisible();
    await expect(dialog.locator('.reserve-qr-symbol svg')).toBeVisible();
    return dialog;
}

// 브라우저마다 다른 헤드리스 탭 가시성 대신 같은 시계와 가시성 이벤트를 재현한다.
const setHidden = (page, hidden) => page.evaluate(value => {
    Object.defineProperty(document, 'hidden', { configurable: true, value });
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: value ? 'hidden' : 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));
}, hidden);

test('QR 첫 만료만 자동 교체하고 두 번째 만료 후 새로고침으로 재개한다', async ({ page, flow }) => {
    const dialog = await openQr(page);
    const refresh = dialog.getByRole('button', { name: '새로고침' });
    await expect(refresh).toBeDisabled();
    await page.clock.fastForward(5_000);
    await expect.poll(() => flow.exchanges).toBe(1);
    await expect(refresh).toBeEnabled();
    flow.expired = true;
    await page.clock.fastForward(115_000);
    await expect.poll(() => flow.issued).toBe(2);
    await expect(dialog.locator('.reserve-qr-approval-code [aria-hidden="true"]')).toHaveText('000002');
    await page.clock.fastForward(120_000);
    await expect(dialog.getByRole('status')).toHaveText('QR이 만료됐어요. 새로고침해주세요.');
    await expect(dialog.locator('.reserve-qr-symbol svg')).toHaveCount(0);
    await expect(dialog.getByRole('timer')).toHaveCount(0);
    const previous = flow.exchanges;
    await page.clock.fastForward(600_000);
    expect([flow.issued, flow.exchanges]).toEqual([2, previous]);
    flow.expired = false;
    await refresh.click();
    await expect(dialog.getByRole('timer')).toBeVisible();
    expect(flow.issued).toBe(3);
});

test('숨겨진 QR은 확인을 쉬고 승인 유예 안에 복귀하면 원래 요청한 화면으로 간다', async ({ page, flow }) => {
    await openQr(page);
    await setHidden(page, true);
    await page.clock.fastForward(121_000);
    expect(flow.exchanges).toBe(0);
    flow.approved = true;
    await setHidden(page, false);
    await expect(page).toHaveURL(/\/my-reservations(?:\?|$)/);
    await expect(page.locator('.reserve-reservation-row')).toHaveCount(reservations.length);
    expect([flow.issued, flow.exchanges]).toEqual([1, 1]);
});

test('긴 절전 후에는 밀린 교환 또는 발급 요청을 보내지 않는다', async ({ page, flow }) => {
    const dialog = await openQr(page);
    await page.clock.fastForward(300_000);
    await expect(dialog.getByRole('status')).toContainText('QR이 만료됐어요.');
    await expect(dialog.locator('.reserve-qr-symbol svg')).toHaveCount(0);
    await page.clock.fastForward(300_000);
    expect([flow.issued, flow.exchanges]).toEqual([1, 0]);
});

const portrait = { width: 402, height: 688 };
const expanded = { width: 402, height: 778 };

async function checkSheet(dialog, height, top = 0) {
    await expect.poll(() => dialog.evaluate((node, viewport) => {
        const root = node.closest('.ant-modal-root');
        const mask = root.querySelector('.ant-modal-mask').getBoundingClientRect();
        const sheet = node.querySelector('.ant-modal-container').getBoundingClientRect();
        const edge = viewport.top + viewport.height;
        return {
            bottomGap: Math.round(Math.abs(sheet.bottom - edge)),
            titleVisible: sheet.top >= viewport.top,
            covered: mask.top <= Math.min(0, viewport.top) + 1 && mask.bottom >= edge - 1,
            locked: document.documentElement.dataset.reserveModalOpen === 'true',
        };
    }, { height, top })).toEqual({ bottomGap: 0, titleVisible: true, covered: true, locked: true });
}

test('모바일 예약 상세는 화면 높이와 키보드 이동을 따라가고 닫으면 목록 위치를 복원한다', async ({ page, isMobile, flow }) => {
    test.skip(!isMobile);
    flow.signedIn = true;
    await page.setViewportSize(portrait);
    await page.goto('/my-reservations');
    const trigger = page.locator('[data-list-item-id="reservation:11"] .reserve-reservation-row-detail');
    await expect(trigger).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    await trigger.scrollIntoViewIfNeeded();
    const before = await page.evaluate(() => scrollY);
    expect(before).toBeGreaterThan(0);
    await trigger.click();
    const dialog = page.getByRole('dialog', { name: '예약 상세' });
    await expect(dialog.getByText('DEMO-11', { exact: true })).toBeVisible();
    await checkSheet(dialog, portrait.height);
    await page.setViewportSize(expanded);
    await checkSheet(dialog, expanded.height);
    // 실제 운영체제 키보드 대신 같은 문서에서 visualViewport 이동·복귀를 전달한다.
    const shift = value => page.evaluate(size => {
        for (const key of ['height', 'offsetTop']) {
            if (size) Object.defineProperty(visualViewport, key, { configurable: true, value: size[key] });
            else delete visualViewport[key];
        }
        visualViewport.dispatchEvent(new Event('resize'));
    }, value);
    await shift({ height: 800, offsetTop: -22 });
    await checkSheet(dialog, 800, -22);
    await shift({ height: 370, offsetTop: 150 });
    await checkSheet(dialog, 370, 150);
    await shift(null);
    await checkSheet(dialog, expanded.height);
    await page.setViewportSize(portrait);
    await checkSheet(dialog, portrait.height);
    await dialog.locator('.ant-modal-close').click();
    await expect(dialog).toBeHidden();
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(before);
    expect(flow.lists).toBeGreaterThan(0);
});

test('모바일 사업자 메뉴에서 검색할 때 로고와 뒤로·메뉴·검색 도구가 함께 사라지고 돌아온다', async ({ page, isMobile, flow }) => {
    test.skip(!isMobile);
    flow.signedIn = true;
    await page.setViewportSize(expanded);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto('/business?tab=reservations&view=list');
    await expect(page.locator('.reserve-reservation-row')).toHaveCount(reservations.length);
    const controls = ['actions', 'back', 'logo', 'workspace-menu'];
    await page.evaluate(names => {
        window.headerTransitions = { leave: [], enter: [] };
        document.addEventListener('animationstart', event => {
            const direction = /^reserve-search-controls-(leave|enter)$/.exec(event.animationName)?.[1];
            if (!direction || !event.target.closest('.reserve-header')) return;
            const name = names.find(item => event.target.classList.contains('reserve-header-' + item));
            if (name) window.headerTransitions[direction].push(name);
        });
    }, controls);
    const recorded = direction => page.evaluate(key => window.headerTransitions[key].slice().sort(), direction);
    await page.getByRole('link', { name: '통합 검색' }).click();
    await expect(page.getByRole('searchbox')).toBeVisible();
    await expect.poll(() => recorded('leave')).toEqual(controls);
    await page.getByRole('button', { name: '취소', exact: true }).click();
    await expect(page).toHaveURL(url => url.pathname === '/business');
    await expect.poll(() => recorded('enter')).toEqual(controls);
    await expect(page.locator('.reserve-header-logo')).toHaveCSS('opacity', '1');
});

async function featureBounds(section) {
    return section.evaluate(node => {
        const header = document.querySelector('.marketing-header').getBoundingClientRect();
        const bounds = node.getBoundingClientRect();
        const visibleEnd = visualViewport.offsetTop + visualViewport.height;
        const device = node.querySelector('.marketing-device').getBoundingClientRect();
        const nextTitle = node.nextElementSibling.querySelector('h2').getBoundingClientRect();
        return {
            topGap: Math.round(Math.abs(bounds.top - header.bottom)),
            bottomGap: Math.round(Math.abs(bounds.bottom - visibleEnd)),
            contentFits: device.top >= header.bottom - 1 && device.bottom <= visibleEnd + 1,
            nextTitleHidden: nextTitle.top >= visibleEnd - 1,
            snap: getComputedStyle(document.documentElement).scrollSnapType,
        };
    });
}

test.describe('소개 사이트', () => {
    // 빌드 검사에서도 해당 장면의 로컬 출처 하나만 허용해요.
    if (introduction) test.use({ baseURL: localOrigin(introduction) });

    test('바 높이가 바뀌어도 통계 필터와 휴대폰 시연은 함께 맞춰져요', async ({ page, isMobile, flow }) => {
        test.skip(!isMobile || !introduction, '격리된 소개 프리뷰 주소를 지정할 때만 실행해요.');
        await page.setViewportSize(portrait);
        await page.emulateMedia({ reducedMotion: 'no-preference', colorScheme: 'dark' });
        await page.goto('/');
        await page.getByRole('navigation', { name: '소개 단계' }).getByRole('button', { name: '사업자 통계' }).click();
        const selector = 'iframe[data-service-preview="business"][data-preview-ready]';
        const preview = page.frameLocator(selector);
        await preview.getByRole('button', { name: '통계 가게 필터' }).click();
        const choices = preview.locator('.reserve-list-filter-fit');
        await expect(choices).toBeVisible();
        const sizes = await choices.evaluate(group => [...group.querySelectorAll('[role=radio]')].map(radio => radio.offsetWidth / group.clientWidth));
        expect(sizes[0]).toBeLessThan(0.8);
        expect(sizes[1]).toBeLessThan(sizes[0]);
        const phone = page.locator('.marketing-phone').filter({ has: page.locator(selector) });
        const measure = () => phone.evaluate(node => {
            const screen = node.querySelector('.marketing-phone-screen');
            const scale = Number(getComputedStyle(screen).getPropertyValue('--phone-scale'));
            const width = screen.getBoundingClientRect().width;
            return Math.abs(width - 402 * scale) < 2 && !node.getAnimations().length ? Math.round(width) : 0;
        });
        await expect.poll(measure).toBeGreaterThan(0);
        const original = await measure();
        await page.setViewportSize(expanded);
        await expect.poll(measure).toBeGreaterThan(original);
        await page.setViewportSize(portrait);
        await expect.poll(measure).toBe(original);
        await expect(choices).toBeVisible();
        expect([flow.issued, flow.exchanges, flow.lists]).toEqual([0, 0, 0]);
    });

    test('모바일 소개 장면은 바 높이가 바뀌어도 다음 제목을 가리고 가로에서는 내용을 볼 수 있다', async ({ page, isMobile, flow }) => {
        test.skip(!isMobile || !introduction, '격리된 소개 프리뷰 주소를 지정할 때만 실행해요.');
        await page.setViewportSize(portrait);
        await page.emulateMedia({ reducedMotion: 'no-preference' });
        await page.goto('/');
        await page.evaluate(() => document.fonts.ready);
        const rail = page.getByRole('navigation', { name: '소개 단계' });
        const scene = page.locator('.marketing-feature.marketing-scene:visible').first();
        await rail.getByRole('button', { name: '가게 탐색' }).click();
        const aligned = { topGap: 0, bottomGap: 0, contentFits: true, nextTitleHidden: true, snap: 'y mandatory' };
        await expect.poll(() => featureBounds(scene)).toEqual(aligned);
        await page.setViewportSize(expanded);
        await expect.poll(() => featureBounds(scene)).toEqual(aligned);
        await page.setViewportSize(portrait);
        await expect.poll(() => featureBounds(scene)).toEqual(aligned);
        await page.setViewportSize({ width: 844, height: 390 });
        await rail.getByRole('button', { name: '가게 탐색' }).click();
        await expect.poll(() => featureBounds(scene).then(layout => layout.topGap)).toBe(0);
        await scene.locator('.marketing-device').scrollIntoViewIfNeeded();
        await expect.poll(() => featureBounds(scene).then(layout => layout.contentFits)).toBe(true);
        expect([flow.issued, flow.exchanges, flow.lists]).toEqual([0, 0, 0]);
    });
});
