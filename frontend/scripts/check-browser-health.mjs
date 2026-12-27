import { chromium, devices } from '@playwright/test';
import process from 'node:process';
import { collectBrowserDiagnostics } from '../e2e/fixtures/browser-diagnostics.js';
import { interceptSignedInBrowserApis, signedInBrowserPlans } from '../e2e/fixtures/signed-in-browser-health.js';

const origin = 'http://localhost:5173';
const apiOrigins = ['http://localhost:8080', 'http://127.0.0.1:8080'];
const localOrigins = new Set([origin, ...apiOrigins]);
const timeout = 12_000;
const safeMethods = new Set(['GET', 'HEAD', 'OPTIONS']);
const anonymousEndpoints = new Set(['/api/auth/session', '/api/member/me']);
const gateFailures = new Set(['screen-not-ready', 'console-error', 'javascript-exception', 'http-server-error', 'network-error']);
const discoveryTabs = page => page.getByRole('navigation', { name: '서비스 탐색' });
const footerLabels = {
    '/guide/user': '사용자 이용안내',
    '/guide/business': '사업자 이용안내',
    '/guide/common': '공통 이용안내',
    '/privacy': '개인정보 처리방침',
};

const plans = [
    ['/', page => discoveryTabs(page).getByRole('link', { name: '홈', exact: true })],
    ['/stores', page => page.getByPlaceholder('가게 검색', { exact: true })],
    ['/benefits', page => page.getByRole('region', { name: '가게 소식', exact: true })],
    ['/waiting', page => page.getByPlaceholder('웨이팅 가게 검색')],
    ['/feed', page => page.getByRole('region', { name: '피드', exact: true })],
    ...Object.entries(footerLabels).map(([path, name]) => [path, page => page.getByRole('heading', { name, exact: true })]),
    ['/login', page => page.getByRole('heading', { name: '로그인', exact: true })],
    ['/signup', page => page.getByRole('heading', { name: '회원가입', exact: true })],
    ['/search', page => page.getByRole('searchbox'), search],
];

async function search(page) {
    const input = page.getByRole('searchbox');
    await input.fill('RESERVE');
    const [result] = await Promise.all([
        page.waitForResponse(response => {
            const url = new URL(response.url());
            return localOrigins.has(url.origin) && response.request().method() === 'GET'
                && /^\/api\/(?:v1\/)?search\/?$/.test(url.pathname) && url.searchParams.get('keyword') === 'RESERVE';
        }),
        input.press('Enter'),
    ]);
    if (!result.ok()) throw new Error('Search API failed');
    await page.locator('[aria-label="통합 검색 결과"][aria-busy="false"]').waitFor({ state: 'visible' });
}

async function configure(context, blocked) {
    await context.route('**/*', async route => {
        const request = route.request();
        const url = new URL(request.url());
        const local = localOrigins.has(url.origin);
        if (local && safeMethods.has(request.method())) return route.continue();
        const reason = local ? 'local write' : 'external origin';
        blocked[reason]++;
        await route.abort('blockedbyclient');
    });
    await context.routeWebSocket('**/*', socket => {
        if (new URL(socket.url()).host === new URL(origin).host) socket.connectToServer();
        else {
            blocked['external origin']++;
            return socket.close();
        }
    });
}

async function inspect(page, observer, plan) {
    const [path, ready, exercise, open] = plan;
    let routeProblem;
    let publicStore;
    let navigation = 'direct';
    let phase = 'Navigation';
    try {
        if (open) {
            navigation = 'click';
            await open(page);
        } else {
            const label = footerLabels[path];
            const control = label ? page.getByRole('contentinfo').getByRole('button', { name: label, exact: true }).first()
                : page.locator('a[href="' + path + '"]:visible').first();
            if (path === '/stores' || await control.count()) {
                navigation = 'click';
                const trigger = path === '/stores' ? discoveryTabs(page).getByRole('link', { name: '탐색', exact: true }) : control;
                await Promise.all([page.waitForURL(url => url.origin === origin && url.pathname === path), trigger.click()]);
            } else {
                const response = await page.goto(path, { waitUntil: 'load' });
                if (!response?.ok()) throw new Error('Document response failed');
            }
            if (new URL(page.url()).pathname !== path) throw new Error('Unexpected route');
        }
        phase = 'Screen readiness';
        await ready(page).first().waitFor({ state: 'visible' });
        phase = 'Screen interaction';
        if (exercise) await exercise(page);
        if (path === '/stores') {
            const firstStore = page.locator('.reserve-explore-page a[href^="/store/"]').first();
            const emptyList = page.getByText('조건에 맞는 가게가 없어요.', { exact: true });
            if (await firstStore.or(emptyList).first().waitFor({ timeout: 4_000 }).then(() => firstStore.isVisible(), () => false)) {
                publicStore = await firstStore.getAttribute('href');
            }
        }
        phase = 'Chromium form audit';
        await observer.checkForms();
    } catch (error) {
        routeProblem = phase + (error.name === 'TimeoutError' ? ' timed out' : ' failed');
    }
    const entries = observer.read();
    observer.reset();
    if (routeProblem) entries.push({ kind: 'screen-not-ready', detail: routeProblem, path: '', count: 1 });
    return { entries, publicStore, navigation };
}

async function inspectProfile(browser, device, blocked, signedIn, visit) {
    const context = await browser.newContext({ ...device, baseURL: origin, serviceWorkers: 'block' });
    try {
        await configure(context, blocked);
        if (signedIn) await interceptSignedInBrowserApis(context, localOrigins, origin);
        // 같은 탭을 이어서 사용해 화면마다 공개 SSE 연결이 새로 열리지 않게 한다.
        const page = await context.newPage();
        page.setDefaultTimeout(timeout);
        const observer = await collectBrowserDiagnostics(page, {
            origin,
            apiOrigins,
            expectedHttp: (method, endpoint, status) => !signedIn && method === 'GET' && status === 401
                && anonymousEndpoints.has(endpoint.replace(/^\/api\/v1\//, '/api/')),
        });
        try {
            await visit(plan => inspect(page, observer, plan));
        } finally {
            await observer.stop();
        }
    } finally {
        await context.close();
    }
}

async function run() {
    try {
        const preview = await fetch(origin, { redirect: 'error', signal: AbortSignal.timeout(3_000) });
        if (!preview.ok) throw new Error();
        await preview.body?.cancel();
    } catch {
        console.error('Local preview unavailable at http://localhost:5173.');
        return 2;
    }
    const browser = await chromium.launch();
    let totalPages = 0;
    let failedPages = 0;
    const blocked = { 'external origin': 0, 'local write': 0 };
    try {
        for (const [label, device] of [['desktop', devices['Desktop Chrome']], ['mobile', devices['Pixel 7']]]) {
            await inspectProfile(browser, device, blocked, false, async inspectPage => {
                let store;
                for (const plan of plans) {
                    const result = await inspectPage(plan);
                    record(label, plan[0], result);
                    if (result.publicStore && /^\/store\/[\da-f-]{36}$/i.test(result.publicStore)) store = result.publicStore;
                }
                if (store) {
                    const result = await inspectPage([store, page => page.getByRole('heading', { level: 1 })]);
                    record(label, '/store/:id', result);
                } else {
                    console.log(label + ' /store/:id skipped (no visible public store link)');
                }
            });
            await inspectProfile(browser, device, blocked, true, async inspectPage => {
                for (const plan of signedInBrowserPlans(label === 'mobile')) {
                    record(label + ' signed-in fixture', plan[0], await inspectPage(plan));
                }
            });
        }
    } finally {
        await browser.close();
    }

    function record(profile, path, { entries, navigation }) {
        totalPages++;
        const failed = entries.some(entry => gateFailures.has(entry.kind));
        if (failed) failedPages++;
        console.log(profile + ' ' + path + ' ' + (failed ? 'failed' : 'ready') + ' (' + navigation + ')');
        for (const entry of entries) {
            console.log('  ' + [entry.kind, entry.detail, entry.path, '×' + entry.count].filter(Boolean).join(' '));
        }
    }

    console.log('Pages checked ' + totalPages + ', failed ' + failedPages);
    console.log('Skipped external requests ' + blocked['external origin'] + ', blocked local writes ' + blocked['local write']);
    return failedPages ? 1 : 0;
}

try {
    process.exitCode = await run();
} catch {
    console.error('Could not start the isolated Chromium preview check.');
    process.exitCode = 2;
}
