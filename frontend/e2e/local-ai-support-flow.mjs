import { Buffer } from 'node:buffer';
import { createServer } from 'vite';
import { chromium, expect } from '@playwright/test';
import { interceptSignedInBrowserApis } from './fixtures/signed-in-browser-health.js';
import { canonicalApiPath } from '../src/api/apiVersion.js';

const port = Number(process.argv[2]);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Expected a loopback support fixture port');
const fixture = `http://127.0.0.1:${port}`;
const mailbox = '/api/inquiries/admin/all';
const sentMail = '/api/admin/mail/sent';
const paths = new Set(['/api/ai/turns/stream', mailbox, sentMail]);
const isFixturePath = path => paths.has(path) || /^\/api\/inquiries\/admin\/[1-9]\d*\/photos$/.test(path)
    || /^\/api\/admin\/mail\/(received|sent)\/[1-9]\d*\/thread$/.test(path);
const refund = '브라우저 점검 중 결제가 두 번 빠졌어요. 환불 부탁해요.';

// 사용 중인 프리뷰와 분리해 검사 대상의 화면과 합성 요청만 연결한다.
const vite = await createServer({ logLevel: 'error', server: {
    host: '127.0.0.1', port: 5391, strictPort: true, open: false, watch: null,
} });
let browser;
try {
    await vite.listen();
    const origin = 'http://127.0.0.1:5391';
    const local = new Set([origin, 'http://localhost:8080', 'http://127.0.0.1:8080']);
    browser = await chromium.launch({ channel: 'chrome', headless: true });
    const context = await browser.newContext({ serviceWorkers: 'block', reducedMotion: 'reduce' });
    await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await interceptSignedInBrowserApis(context, local, origin);
    await context.route(url => local.has(url.origin) && isFixturePath(canonicalApiPath(url.pathname)), async route => {
        const request = route.request();
        if (request.method() === 'OPTIONS') return route.fallback();
        const url = new URL(request.url());
        const reply = await fetch(fixture + canonicalApiPath(url.pathname) + url.search, {
            method: request.method(), body: request.postData() ?? undefined, headers: { 'content-type': 'application/json' }, redirect: 'error',
        });
        return route.fulfill({ status: reply.status, contentType: reply.headers.get('content-type') || 'application/json',
            headers: { 'access-control-allow-origin': origin, 'access-control-allow-credentials': 'true' },
            body: Buffer.from(await reply.arrayBuffer()) });
    });
    const page = await context.newPage();
    const renderErrors = [];
    page.on('pageerror', error => renderErrors.push(error.message));
    page.on('console', message => {
        if (message.text().includes('Maximum update depth exceeded')) renderErrors.push(message.text());
    });
    await page.goto(origin, { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: '메시지 열기', exact: true }).click();
    const chat = page.locator('.reserve-chat-panel');
    await chat.getByRole('button', { name: 'AI 도우미', exact: true }).click();
    const log = chat.getByRole('log', { name: 'AI 도우미 대화' });
    const ask = async (question, expected) => {
        await chat.getByRole('textbox', { name: 'AI 도우미에게 질문' }).fill(question);
        await chat.getByRole('button', { name: 'AI로 질문 보내기' }).click();
        await expect(log.getByText(expected)).toBeVisible({ timeout: 12000 });
    };
    await ask('예약은 어떻게 하나요?', /가게마다 예약 방식이 달라요.*신청해주세요/);
    await expect(log.getByRole('link', { name: /예약은 어떻게 하나요/ })).toBeVisible();
    await ask('내 최근 예약을 보여주세요.', '합성 본인 예약 장소');
    await expect(log.getByText('합성 다른 회원 예약 장소')).toHaveCount(0);
    await ask(refund, /결제 내역을 담당자가 확인할 수 있게 문의를 접수해 드릴까요\?.*하루 최대 3건/);
    await expect(log.getByText('문의가 접수되었어요.', { exact: true })).toHaveCount(0);
    await expect(log.getByRole('button', { name: '문의 접수하기' })).toHaveCount(0);
    await ask('네, 접수해 주세요.', '문의가 접수되었어요.');
    await expect(log.getByRole('button', { name: '문의 접수하기' })).toHaveCount(0);
    const listResponse = (path, source = null) => page.waitForResponse(response => {
        const url = new URL(response.url());
        return response.request().method() === 'GET' && canonicalApiPath(url.pathname) === path
            && url.searchParams.get('summary') === 'true' && url.searchParams.get('source') === source
            && url.searchParams.get('page') === '0' && url.searchParams.get('size') === '20';
    });
    const queueLoaded = listResponse(mailbox, 'SITE');
    await page.goto(origin + '/admin?tab=inquiries&mailFolder=sent', { waitUntil: 'domcontentloaded' });
    expect((await queueLoaded).status()).toBe(200);
    const queue = page.locator('[data-workspace-panel="inquiries"]');
    const request = queue.locator('.reserve-maillist-main').filter({ hasText: refund });
    await expect(request).toBeVisible({ timeout: 12000 });
    await expect(queue.locator('.reserve-maillist-main').filter({ hasText: '합성 일반 문의' }).first()).toBeVisible();
    await expect(queue.getByText('합성 외부 메일', { exact: true })).toHaveCount(0);
    await request.click();
    const thread = queue.getByRole('region', { name: '메일 대화' });
    await expect(thread.getByText('합성 일반 문의', { exact: true })).toHaveCount(0);
    await expect(thread.getByText(refund, { exact: true })).toBeVisible();

    const adminUrls = [];
    page.on('framenavigated', frame => {
        if (frame === page.mainFrame()) adminUrls.push(frame.url());
    });
    const receivedLoaded = listResponse(mailbox, 'EMAIL');
    await page.getByText('메일함', { exact: true }).first().click();
    const mailPanel = page.locator('[data-workspace-panel="mailbox"]');
    await expect(mailPanel).toBeVisible();
    await expect(page).toHaveURL(/tab=mailbox&mailFolder=received&page=1$/);
    expect((await receivedLoaded).status()).toBe(200);
    await expect(mailPanel.locator('.reserve-maillist-main').filter({ hasText: '합성 외부 메일' })).toBeVisible();
    await expect(mailPanel.getByText('합성 일반 문의', { exact: true })).toHaveCount(0);
    await expect(mailPanel.getByText(refund, { exact: false })).toHaveCount(0);
    const sentLoaded = listResponse(sentMail);
    await mailPanel.getByRole('radio', { name: '보낸 메일' }).click();
    await expect(page).toHaveURL(/tab=mailbox&mailFolder=sent&page=1$/);
    expect((await sentLoaded).status()).toBe(200);

    await page.getByText('문의 관리', { exact: true }).first().click();
    await expect(request).toBeVisible();
    await expect(page).toHaveURL(/tab=inquiries&page=1$/);
    await page.goBack();
    await expect(mailPanel).toBeVisible();
    await expect(page).toHaveURL(/tab=mailbox&mailFolder=sent&page=1$/);
    expect(adminUrls).toHaveLength(4);
    expect(renderErrors).toEqual([]);
    console.log('Verified support chats, administrator lists, folder switching, and browser Back in local Chrome.');
} finally {
    await browser?.close();
    await vite.close();
}
