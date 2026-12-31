import process from 'node:process';
import { expect, test as base } from './fixtures/releaseTest.js';
import { canonicalApiPath } from '../src/api/apiVersion.js';

const built = process.env.RESERVE_E2E_DIST === 'true';
const user = { id: 41, name: '검사 회원', email: 'test@example.invalid', role: 'BUSINESS', termsAgreed: true };
const empty = { content: [], page: { number: 0, totalElements: 0, totalPages: 0 } };
const stores = ['모던 필라테스 스튜디오', '청담 헤어살롱'].map((name, index) => ({
    name, id: index + 1, publicId: '00000000-0000-4000-8000-00000000000' + (index + 1),
    ownerId: user.id, category: '체험', status: 'ACTIVE', reservationEnabled: true,
}));

const test = base.extend({
    checks: [async ({ page, baseURL }, use) => {
        const origin = new URL(baseURL);
        expect(['127.0.0.1', 'localhost']).toContain(origin.hostname);
        await page.routeWebSocket(url => url.host !== origin.host, socket => socket.close());
        const headers = { 'access-control-allow-origin': origin.origin, 'access-control-allow-credentials': 'true' };
        const state = { reads: 0, disconnects: 0, limited: false, documents: 0, loadedDocuments: 0, failures: [] };
        page.on('domcontentloaded', () => state.loadedDocuments++);
        page.on('pageerror', error => state.failures.push(error.name));
        page.on('request', request => {
            if (request.resourceType() === 'document' && request.frame() === page.mainFrame()) state.documents++;
        });
        await page.route(url => url.origin !== origin.origin || url.pathname.startsWith('/api/'), route => {
            const request = route.request();
            const path = canonicalApiPath(new URL(request.url()).pathname);
            if (!path.startsWith('/api/') || /^\/api\/\d+\/envelope/.test(path)) return route.abort();
            if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: {
                ...headers, 'access-control-allow-methods': 'GET, OPTIONS',
                'access-control-allow-headers': request.headers()['access-control-request-headers'] ?? 'content-type',
            } });
            if (request.method() !== 'GET') {
                state.failures.push(request.method());
                return route.abort();
            }
            const ok = data => route.fulfill({ headers, json: { success: true, data } });
            if (path === '/api/service-admission') return ok({ mode: 'OFF', state: 'BYPASS' });
            if (path === '/api/auth/session') return ok({ member: user, refreshPossible: false });
            if (path === '/api/member/me') return ok(user);
            if (path === '/api/chat/unread') return ok(0);
            if (path === '/api/feed/config') return ok({ enabled: true });
            if (path === '/api/feed/me/profile') return ok({ nickname: '내 프로필', mine: true, publicId: stores[0].publicId });
            if (path === '/api/stores/my') {
                state.reads++;
                if (state.reads <= state.disconnects) return route.abort('failed');
                if (state.limited) return route.fulfill({ status: 429, headers: { ...headers, 'retry-after': '30' }, json: { success: false } });
                return ok(stores);
            }
            if (path.endsWith('/statistics')) return ok({ averageRating: 0, reviewCount: 0, reservationTrend: [], statusDistribution: [] });
            if (path.endsWith('/events')) return route.fulfill({ headers, contentType: 'text/event-stream', body: 'retry: 60000\n\n' });
            if (path === '/api/feed/me/posts' || path === '/api/feed/posts' || path.startsWith('/api/chat/')) return ok(empty);
            return ok([]);
        });
        await use(state);
        expect(state.failures).toEqual([]);
    }, { auto: true }],
});

test.use({ serviceWorkers: 'block', screenshot: 'off', trace: 'off', video: 'off' });

for (const persistent of [false, true]) {
    test(persistent ? '프로필 모듈이 계속 없으면 한 번만 새로고침한 뒤 직접 복구해요'
        : '프로필 모듈을 처음에 못 받아도 프로필로 복구해요', { tag: '@release-smoke' }, async ({ page, checks }) => {
        let attempts = 0, retries = 0, unavailable = persistent;
        await page.route(url => /\/PublicProfile(?:-[\w-]+\.js|\.jsx)$/.test(url.pathname), route => {
            attempts++;
            const retry = new URL(route.request().url()).searchParams.has('retry');
            if (retry) retries++;
            const blocked = built ? checks.documents === 1 && !retry : attempts === 1;
            return unavailable || blocked ? route.abort('failed') : route.continue();
        });
        await page.goto('/profile');
        if (persistent) {
            await expect.poll(() => checks.loadedDocuments).toBe(2);
            const alert = page.getByRole('alert').filter({ hasText: '화면을 불러오지 못했어요' });
            await expect(alert).toBeVisible();
            unavailable = false;
            await alert.getByRole('button', { name: '새로고침' }).click();
        }
        await expect(page.getByRole('button', { name: '프로필 수정' })).toBeVisible();
        expect(attempts).toBeGreaterThanOrEqual(2);
        expect(checks.documents).toBeLessThanOrEqual(persistent ? 3 : 2);
        if (built) {
            expect(retries).toBeGreaterThan(0);
            expect(checks.documents).toBe(persistent ? 3 : 1);
        }
    });
}

test('프로필과 게시물 조회가 끊겼다가 복구되면 정상적인 빈 목록을 보여줘요', async ({ page, checks }) => {
    const reads = { '/api/feed/me/profile': 0, '/api/feed/me/posts': 0 };
    await page.route(url => Object.hasOwn(reads, canonicalApiPath(url.pathname)), route => {
        const request = route.request();
        if (request.method() !== 'GET') return route.fallback();
        const path = canonicalApiPath(new URL(request.url()).pathname);
        return ++reads[path] <= 2 ? route.abort('failed') : route.fallback();
    });
    await page.goto('/profile');
    await expect(page.getByText('내 프로필', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('아직 작성한 게시물이 없어요.')).toBeVisible();
    expect(Object.values(reads)).toEqual([3, 3]);
    expect(checks.documents).toBe(1);
});

test('내 가게 모듈 요청이 끊기면 조회를 중복하지 않고 복구해요', { tag: '@release-smoke' }, async ({ page, checks }) => {
    let attempts = 0;
    await page.route(url => /\/MyStores(?:-[\w-]+\.js|\.jsx)$/.test(url.pathname), route => {
        attempts++;
        const retry = new URL(route.request().url()).searchParams.has('retry');
        return (built ? !retry : attempts === 1) ? route.abort('failed') : route.continue();
    });
    await page.goto('/my-stores');
    await expect(page.getByRole('button', { name: stores[0].name + ' 수정' })).toBeVisible();
    expect(attempts).toBeGreaterThanOrEqual(2);
    if (built) expect(checks.documents).toBe(1);
    expect(checks.reads).toBe(1);
});

for (const disconnects of [2, 3]) {
    test('내 가게 조회가 ' + disconnects + '번 끊긴 뒤 재시도 한도를 지켜요', async ({ page, checks }) => {
        checks.disconnects = disconnects;
        await page.goto('/my-stores');
        if (disconnects === 3) {
            await expect(page.getByText(/서버에 연결할 수 없어 가게 목록을/)).toBeVisible();
            expect(checks.reads).toBe(3);
            await page.getByRole('button', { name: '다시 불러오기' }).click();
        }
        await expect(page.getByRole('button', { name: stores[0].name + ' 수정' })).toBeVisible();
        expect(checks.reads).toBe(disconnects + 1);
        expect(checks.documents).toBe(1);
    });
}

test('가게 조회가 제한되면 자동으로 반복하지 않아요', async ({ page, checks }) => {
    checks.limited = true;
    await page.goto('/my-stores');
    await expect(page.getByText(/요청이 잠시 제한/).first()).toBeVisible();
    expect(checks.reads).toBe(1);
});

test('사업자 피드 글쓰기는 내 가게를 다시 조회해 연결할 수 있어요', async ({ page, checks }) => {
    checks.disconnects = 2;
    await page.goto('/feed');
    await page.getByRole('button', { name: '새 글 작성', exact: true }).click();
    const editor = page.getByRole('dialog', { name: '피드 글쓰기' });
    const select = editor.getByRole('combobox', { name: '연결할 내 가게' });
    await expect(select).toBeVisible();
    await expect.poll(() => checks.reads).toBe(3);
    await select.click();
    await page.getByText(stores[1].name, { exact: true }).last().click();
    await expect(editor).toContainText(stores[1].name);
    await expect(editor.getByText('내 가게를 불러오지 못했어요.')).toHaveCount(0);
    expect(checks.reads).toBe(3);
});

test('통계 필터에서 가게 이름만큼 공간을 쓰고 선택을 반영해요', async ({ page }) => {
    await page.goto('/business?tab=analytics');
    await page.getByRole('button', { name: '통계 가게 필터' }).click();
    const group = page.locator('.reserve-list-filter-fit');
    const first = group.getByRole('radio', { name: stores[0].name });
    const second = group.getByRole('radio', { name: stores[1].name });
    await expect(first).toBeVisible();
    const width = (await group.boundingBox()).width;
    expect((await first.boundingBox()).width).toBeLessThan(width * 0.8);
    expect((await second.boundingBox()).width).toBeLessThan((await first.boundingBox()).width);
    await second.click();
    await page.getByRole('button', { name: '적용', exact: true }).click();
    await expect(page).toHaveURL(/statisticsStore=2/);
});
