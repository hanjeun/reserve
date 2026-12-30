import { createRequire } from 'node:module';
import { devices } from '@playwright/test';
import { expect, test } from './fixtures/releaseTest.js';
import { collectBrowserDiagnostics } from './fixtures/browser-diagnostics.js';
import { canonicalApiPath } from '../src/api/apiVersion.js';

test.use({ serviceWorkers: 'block' });

const member = { id: 91, name: '승인 확인용', email: 'qr@example.test', role: 'USER', termsAgreed: true };
const challenge = { id: '00000000-0000-4000-8000-000000000091', code: '042815', interval: 5, expiresIn: 120 };
const approvalPath = `/qr/approve#request=${challenge.id}`;
const codeField = page => page.getByLabel('화면에 표시된 숫자 6자리');
const approveButton = page => page.getByRole('button', { name: '로그인 승인', exact: true });
const diagnostics = new WeakMap();

async function checkBrowser(page) {
    const monitor = diagnostics.get(page);
    if (!monitor) return;
    await monitor.stop();
    expect(monitor.read().filter(entry => entry.kind !== 'request-cancelled')).toEqual([]);
}

test.afterEach(async ({ page }) => checkBrowser(page));

async function preview(page, baseURL, flow, signedIn = null) {
    const local = new URL(baseURL);
    expect(['localhost', '127.0.0.1', '[::1]']).toContain(local.hostname);
    const context = page.context();
    const apiOrigins = [];
    diagnostics.set(page, await collectBrowserDiagnostics(page, {
        origin: local.origin, apiOrigins, captureIssues: context.browser()?.browserType().name() === 'chromium',
        expectedHttp: (method, path, status) => method === 'POST' && canonicalApiPath(path) === '/api/auth/qr-login/approve'
            && (status === 400 || status === 410 && flow.expired),
    }));
    await context.routeWebSocket(url => url.host !== local.host, socket => socket.close());
    // 개발 서버에서 API 출처가 달라도 모든 API는 여기서 끝내고 로컬 앱 자원만 통과시켜요.
    await context.route(url => url.origin !== local.origin || url.pathname.startsWith('/api/'), async route => {
        const request = route.request();
        const url = new URL(request.url());
        const path = canonicalApiPath(url.pathname);
        if (!path.startsWith('/api/')) return route.abort();
        if (!apiOrigins.includes(url.origin)) apiOrigins.push(url.origin);
        const ok = data => route.fulfill({ json: { success: true, data } });
        const fail = (status, message) => route.fulfill({ status, json: { success: false, message } });
        if (request.resourceType() === 'eventsource') return route.fulfill({ contentType: 'text/event-stream', body: 'retry: 60000\n\n' });
        if (path === '/api/auth/session') return ok({ member: signedIn, refreshPossible: false });
        if (path === '/api/auth/login-policy') return ok({ qrLoginEnabled: true });
        if (path === '/api/member/me') return ok(signedIn);
        if (path === '/api/reservations/my/page') {
            flow.listMember = signedIn?.id;
            return ok({ content: [], page: { number: 0, size: 15, totalElements: 0, totalPages: 0 } });
        }
        if (request.method() !== 'POST') return ok(null);
        if (path === '/api/auth/login' || path === '/api/auth/agree-terms') {
            flow.step = path;
            signedIn = member;
            return ok(member);
        }
        if (path === '/api/auth/qr-login/requests') {
            flow.issue = request.postDataJSON();
            return ok(challenge);
        }
        if (path === '/api/auth/qr-login/approve') {
            const body = request.postDataJSON();
            flow.approvals.push({ body, memberId: request.headers()['x-reserve-member-id'] });
            if (flow.expired) return fail(410, '만료된 요청이에요.');
            if (body.id !== challenge.id || body.code !== challenge.code) return fail(400, '승인 번호를 확인해주세요.');
            await flow.gate;
            flow.approved = true;
            return ok(null);
        }
        if (path === '/api/auth/qr-login/exchange') {
            flow.exchange = request.postDataJSON();
            if (!flow.approved) return ok({ state: 'PENDING' });
            if (flow.mfa) return ok({ state: 'MFA', mfa: flow.mfa });
            signedIn = member;
            return ok({ state: 'COMPLETE', member });
        }
        if (path === '/api/auth/mfa/verify' && flow.mfa) {
            flow.proof = request.postDataJSON();
            return ok({ ...flow.mfa, verified: true });
        }
        if (path === '/api/auth/mfa/finish' && flow.proof) {
            signedIn = member;
            return ok(null);
        }
        return fail(404, '준비되지 않은 요청이에요.');
    });
}

async function openQr(page) {
    await page.goto('/my-reservations');
    await expect(page).toHaveURL(/\/login$/);
    const button = page.getByRole('button', { name: 'QR로 로그인', exact: true });
    await expect(button).toBeEnabled();
    await button.click();
    const modal = page.getByRole('dialog', { name: 'QR로 로그인' });
    await expect(modal.getByRole('timer')).toBeVisible();
    return modal;
}

async function scanQr(phone, modal) {
    // 화면에 렌더링된 QR을 메모리에서만 읽고, 배포용 QR도 경로와 해시만 로컬로 열어요.
    const image = await modal.locator('.reserve-qr-symbol svg').screenshot({ animations: 'disabled' });
    // WebKit도 같은 로컬 출처에서 메모리 이미지의 blob URL을 읽을 수 있게 한다.
    await phone.route('/__qr-reader__.html', route => route.fulfill({
        contentType: 'text/html', body: '<!doctype html><div id="reader"></div>',
    }), { times: 1 });
    await phone.goto('/__qr-reader__.html');
    await phone.addScriptTag({ path: createRequire(import.meta.url).resolve('html5-qrcode/html5-qrcode.min.js') });
    const link = new URL(await phone.evaluate(async png => {
        const file = new File([Uint8Array.from(atob(png), c => c.charCodeAt(0))], 'qr.png', { type: 'image/png' });
        return new window.Html5Qrcode('reader').scanFile(file, false);
    }, image.toString('base64')));
    const path = link.pathname + link.search + link.hash;
    expect(path).toBe(approvalPath);
    await phone.goto(path);
}

async function expectReservations(page, flow) {
    await expect(page).toHaveURL(/\/my-reservations(?:\?|$)/);
    await expect(page.getByRole('heading', { name: '내 예약 확인' })).toBeVisible();
    await expect.poll(() => flow.listMember).toBe(member.id);
    expect(flow.exchange).toEqual({ id: challenge.id });
}

test('PC 로그인 QR을 휴대폰으로 읽고 같은 회원의 승인 후 내 예약으로 돌아와요', async ({ page, browser, baseURL }) => {
    const gate = Promise.withResolvers();
    const flow = { approvals: [], gate: gate.promise };
    await preview(page, baseURL, flow);
    const modal = await openQr(page);
    expect(flow.issue).toEqual({ rememberMe: false });
    const code = await modal.locator('.reserve-qr-approval-code [aria-hidden="true"]').innerText();
    expect(code).toBe(challenge.code);
    const device = browser.browserType().name() === 'webkit' ? devices['iPhone 15 Pro'] : devices['Pixel 7'];
    const phone = await browser.newPage({ ...device, baseURL, serviceWorkers: 'block', reducedMotion: 'reduce' });
    try {
        await preview(phone, baseURL, flow, member);
        await scanQr(phone, modal);
        const input = codeField(phone);
        const submit = approveButton(phone);
        await input.fill(code.slice(0, 5));
        await expect(submit).toBeDisabled();
        await input.fill(code);
        await submit.click();
        await expect(input).toBeDisabled();
        await expect(submit).toBeDisabled();
        await expect(modal).toBeVisible();
        gate.resolve();
        await expect(phone.getByText('로그인을 승인했어요. QR을 띄운 화면에서 계속해주세요.')).toBeVisible();
        await expect(phone.getByText(/직접 연 로그인 화면/)).toHaveCount(0);
        expect(flow.approvals).toEqual([{ body: { id: challenge.id, code }, memberId: String(member.id) }]);
        await page.bringToFront();
        await expectReservations(page, flow);
        await checkBrowser(phone);
    } finally {
        gate.resolve();
        await phone.close();
    }
});

test('추가 인증이 필요하면 QR 교환만으로 보호 화면이 열리지 않아요', async ({ page, baseURL }) => {
    const flow = { approved: true, mfa: { mfaRequired: true, purpose: 'RISK_LOGIN', totpAvailable: true } };
    await preview(page, baseURL, flow);
    await openQr(page);
    await expect(page).toHaveURL(/\/login\?mfa=1$/);
    const panel = page.getByRole('region', { name: '추가 인증' });
    await panel.getByRole('button', { name: '인증 앱 코드로 확인' }).click();
    expect(flow.listMember).toBeUndefined();
    await panel.getByPlaceholder('6자리 인증 코드').fill('381942');
    await panel.getByRole('button', { name: '확인', exact: true }).click();
    await expectReservations(page, flow);
    expect(flow.proof).toEqual({ kind: 'TOTP', proof: '381942' });
});

test('번호가 틀리면 재시도할 수 있고 만료된 요청은 다시 승인할 수 없어요', async ({ page, baseURL }) => {
    const flow = { approvals: [] };
    await preview(page, baseURL, flow, member);
    await page.goto(approvalPath);
    await codeField(page).fill('111111');
    await approveButton(page).click();
    await expect(page.locator('form [role="alert"]')).toHaveText('승인 번호를 확인해주세요.');
    flow.expired = true;
    await codeField(page).fill(challenge.code);
    await approveButton(page).click();
    await expect(page.getByText('QR을 띄운 화면에서 새 QR을 스캔해주세요.')).toBeVisible();
    await expect(approveButton(page)).toHaveCount(0);
    expect(flow.approvals).toHaveLength(2);
    expect(flow.approved).toBeFalsy();
});

for (const terms of [false, true]) {
    test(`${terms ? '약관 동의' : '로그인'} 후 원래 QR로 돌아오고 숫자를 입력하기 전에는 승인하지 않아요`, async ({ page, baseURL }) => {
        const flow = { approvals: [] };
        await preview(page, baseURL, flow, terms ? { ...member, termsAgreed: false } : null);
        await page.goto(approvalPath);
        if (terms) {
            await expect(page).toHaveURL(/\/signup\/social$/);
            await page.getByRole('checkbox', { name: /서비스 이용약관/ }).check();
            await page.getByRole('checkbox', { name: /개인정보 처리방침/ }).check();
            await page.getByRole('button', { name: '시작하기' }).click();
        } else {
            await expect(page).toHaveURL(/\/login$/);
            await page.getByPlaceholder('이메일 주소').fill(member.email);
            await page.getByPlaceholder('비밀번호').fill('sample-password');
            await page.getByRole('main').getByRole('button', { name: '로그인', exact: true }).click();
        }
        await expect(page).toHaveURL(approvalPath);
        await expect(codeField(page)).toHaveValue('');
        await expect(approveButton(page)).toBeDisabled();
        expect(flow.step).toBe(terms ? '/api/auth/agree-terms' : '/api/auth/login');
        expect(flow.approvals).toEqual([]);
    });
}
