import { expect, test } from './fixtures/releaseTest.js';
import { Buffer } from 'node:buffer';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { canonicalApiPath } from '../src/api/apiVersion.js';

test('messenger swaps decoded theme images and opens a document chooser from the input menu', async ({ page, isMobile }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await mockApi(page, account, [{ roomId: 1, type: 'SUPPORT', viewerRole: 'MEMBER' }]);
    await page.route('**/api/chat/images/config', route => ok(route, { enabled: true, documentsEnabled: true }));
    if (isMobile) await page.goto('/messages');
    else {
        await page.goto('/');
        await page.getByRole('button', { name: '메시지 열기' }).click();
    }
    const cover = page.locator('.reserve-messenger-brand-cover img');
    const avatar = page.locator('.reserve-messenger-welcome-sender img');
    const checkImage = async (image, path) => {
        await expect(image).toHaveAttribute('src', path);
        await expect(image).toBeVisible();
        await image.evaluate(node => node.decode());
        const size = await image.boundingBox();
        expect(size.width).toBeGreaterThan(0);
        expect(size.height).toBeGreaterThan(0);
    };
    const darkCover = /^\/images\/messenger-cover-dark\.png\?v=[a-f0-9]{12}$/;
    const darkAvatar = /^\/icons\/RESERVE_logo_dark\.png\?v=[a-f0-9]{12}$/;
    await checkImage(cover, darkCover);
    await checkImage(avatar, darkAvatar);
    await expect(page.locator('.reserve-messenger-brand-cover')).toHaveCSS('height', '200px');
    await expect(page.locator('.reserve-messenger-welcome-sender .reserve-messenger-avatar')).toHaveCSS('width', '40px');
    await page.emulateMedia({ colorScheme: 'light' });
    await checkImage(cover, /^\/images\/messenger-cover-light\.png\?v=[a-f0-9]{12}$/);
    await checkImage(avatar, '/icons/RESERVE_logo.png');
    await page.emulateMedia({ colorScheme: 'dark' });
    await checkImage(cover, darkCover);
    await checkImage(avatar, darkAvatar);
    await page.getByRole('navigation', { name: '메신저 화면' }).getByRole('button', { name: '대화', exact: true }).click();
    await supportConversation(page).click();
    const tools = page.getByRole('button', { name: '채팅 입력 도구' });
    await expect(page.getByLabel('첨부할 파일 선택')).toBeEnabled();
    await expect(tools).toHaveCSS('height', '44px');
    await expect(tools).toHaveCSS('width', '44px');
    await tools.press('ArrowDown');
    const file = page.getByRole('menuitem', { name: '파일 선택', exact: true });
    await expect(file).toBeFocused();
    await expect(file).toHaveCSS('height', '44px');
    const popover = page.locator('.ant-popover').filter({ has: file });
    await expect(popover).toHaveCSS('position', isMobile ? 'absolute' : 'fixed');
    await file.press('Escape');
    await expect(tools).toBeFocused();
    await expect(tools).toHaveAttribute('aria-expanded', 'false');
    if (isMobile) await tools.tap();
    else await tools.click();
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), file.click()]);
    expect(chooser.isMultiple()).toBe(true);
    await chooser.setFiles({ name: 'note.txt', mimeType: 'text/plain', buffer: Buffer.from('demo') });
    const remove = page.getByRole('button', { name: '첨부 파일 제거: note.txt' });
    await expect(remove).toBeVisible();
    await remove.click();
    await expect(remove).toHaveCount(0);
    await expect(tools).toBeFocused();
    await expect(page.getByRole('textbox', { name: '메시지 입력' })).toBeVisible();
});

test('chat uses compact thumbnails and opens the original after loading', async ({ page }, testInfo) => {
    await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'no-preference' });
    const stock = await readFile(new URL('../public/images/discovery-v3/dining-cover.webp', import.meta.url), 'base64');
    const samples = await page.evaluate(async data => {
        const image = new Image();
        image.src = 'data:image/webp;base64,' + data;
        await image.decode();
        return [[900, 600], [600, 900]].map(([width, height]) => {
            const original = Object.assign(document.createElement('canvas'), { width, height });
            const scale = Math.max(width / image.width, height / image.height);
            const dw = image.width * scale;
            const dh = image.height * scale;
            original.getContext('2d').drawImage(image, (width - dw) / 2, (height - dh) / 2, dw, dh);
            const factor = 320 / Math.max(width, height);
            const thumbnail = Object.assign(document.createElement('canvas'), {
                width: Math.round(width * factor), height: Math.round(height * factor),
            });
            thumbnail.getContext('2d').drawImage(original, 0, 0, thumbnail.width, thumbnail.height);
            return {
                width, height,
                original: original.toDataURL('image/jpeg', 0.92).split(',')[1],
                thumbnail: thumbnail.toDataURL('image/jpeg', 0.82).split(',')[1],
            };
        });
    }, stock);
    const captionText = '사진을 같이 보냈어요.';
    await mockApi(page, account, [{ roomId: 1, type: 'SUPPORT', viewerRole: 'MEMBER' }]);
    await page.route('**/api/chat/images/config', route => ok(route, { enabled: true, maxBytes: 8388608 }));
    await page.route('**/api/chat/support/open', route => ok(route, {
        roomId: 1, type: 'SUPPORT', viewerRole: 'MEMBER', canSend: true, messages: [],
    }));
    const uploads = [];
    let acceptFirst;
    const firstUpload = new Promise(resolve => { acceptFirst = resolve; });
    await page.route('**/api/chat/rooms/1/images', async route => {
        const request = route.request();
        const form = await new Response(request.postDataBuffer(), { headers: request.headers() }).formData();
        const index = uploads.length;
        const { width, height } = samples[index];
        const clientMessageId = form.get('clientMessageId');
        const content = form.get('content');
        uploads.push({ clientMessageId, content });
        if (index === 0) await firstUpload;
        return ok(route, {
            id: 81 + index, senderRole: 'MEMBER', canRetract: true,
            content, clientMessageId,
            imageUrl: '/api/chat/images/' + (81 + index),
            imageThumbnailUrl: '/api/chat/images/' + (81 + index) + '/thumbnail',
            imageWidth: width, imageHeight: height, createdAt: '2026-11-17T10:00:00',
        });
    });
    let release;
    const responseGate = new Promise(resolve => { release = resolve; });
    const originals = [];
    const thumbnails = [];
    const checks = [];
    await page.route(/\/api\/chat\/images\/8[12](?:\/thumbnail)?$/, async route => {
        const path = new URL(route.request().url()).pathname;
        const preview = path.endsWith('/thumbnail');
        const index = path.includes('/82') ? 1 : 0;
        if (route.request().method() === 'HEAD') {
            checks.push(path);
            return route.fulfill({ status: 204 });
        }
        (preview ? thumbnails : originals).push(path);
        if (!preview) await responseGate;
        return route.fulfill({ contentType: 'image/jpeg', body: Buffer.from(samples[index][preview ? 'thumbnail' : 'original'], 'base64') });
    });
    const mobile = testInfo.project.name === 'mobile-chromium';
    if (mobile) await page.goto('/messages');
    else {
        await page.goto('/');
        await page.getByRole('button', { name: '메시지 열기' }).click();
    }
    await page.getByRole('navigation', { name: '메신저 화면' }).getByRole('button', { name: '대화', exact: true }).click();
    await supportConversation(page).click();
    await expect(page.getByLabel('첨부할 사진 선택')).toBeEnabled();
    await page.getByRole('textbox', { name: '메시지 입력' }).fill(captionText);
    await page.getByRole('button', { name: '채팅 입력 도구' }).click();
    const [photoChooser] = await Promise.all([
        page.waitForEvent('filechooser'), page.getByRole('menuitem', { name: '사진 선택', exact: true }).click(),
    ]);
    await photoChooser.setFiles(samples.map(({ original }, index) => ({
        name: 'photo-' + index + '.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(original, 'base64'),
    })));
    await expect(page.getByAltText('첨부 사진')).toHaveCount(2);
    await page.getByRole('button', { name: '보내기', exact: true }).click();
    const messenger = page.locator('.reserve-messenger');
    const photos = messenger.locator('.reserve-chat-attachment-row');
    const tiles = photos.getByRole('button', { name: '사진 크게 보기' });
    try {
        await expect.poll(() => uploads.length).toBe(1);
        await expect(photos.getByAltText('전송한 사진 미리보기')).toHaveCount(2);
        await expect(photos.locator('[data-pending="true"]')).toHaveCount(2);
        await expect(photos.first().locator('.reserve-chat-attachment-surface')).toHaveCSS('opacity', '0.55');
        await expect(messenger.locator('.reserve-chat-composer')).toHaveCSS('height', '54px');
        await expect(messenger.locator('.reserve-chat-draft-photo')).toHaveCount(0);
        await expect(tiles).toHaveCount(0);
        expect(uploads).toHaveLength(1);
        expect(thumbnails).toHaveLength(0);
    } finally { acceptFirst(); }
    await expect(tiles).toHaveCount(2);
    await expect(photos).toHaveCount(2);
    await expect(photos.getByAltText('전송한 사진 미리보기')).toHaveCount(0);
    await expect(photos.locator('[data-pending="true"]')).toHaveCount(0);
    for (const row of await photos.all()) {
        const action = row.getByRole('button', { name: '메시지 관리' });
        if (!mobile) {
            await row.locator('.reserve-chat-attachment-line').hover();
            await expect(action).toHaveCSS('opacity', '1');
        }
        await expect(action).toHaveCSS('width', '44px');
        await expect(action).toHaveCSS('height', '44px');
        const bounds = await action.boundingBox();
        const image = await row.getByRole('button', { name: '사진 크게 보기' }).boundingBox();
        expect(bounds.x + bounds.width).toBeLessThanOrEqual(image.x);
    }
    expect(uploads.map(upload => upload.content)).toEqual([captionText, '']);
    expect(uploads[0].clientMessageId).toMatch(/^attachments_[a-f0-9-]{32,36}_0$/);
    expect(uploads[1].clientMessageId).toBe(uploads[0].clientMessageId.slice(0, -1) + '1');
    expect(thumbnails).toHaveLength(2);
    expect(originals).toEqual([]);
    const caption = messenger.locator('.reserve-chat-message-bubble').getByText(captionText, { exact: true });
    await expect(caption).toBeVisible();
    const { wide, tall, captionY } = await caption.evaluate(async text => {
        const thread = text.closest('.reserve-messenger-thread-body');
        const buttons = Array.from(thread.querySelectorAll('.reserve-chat-attachment-row .reserve-chat-photo'));
        await Promise.all(buttons.map(button => button.querySelector('img').decode()));
        await Promise.all(buttons.flatMap(button => button.closest('.reserve-chat-bubble-group')
            .getAnimations().map(animation => animation.finished)));
        const [wide, tall] = buttons.map(button => button.getBoundingClientRect().toJSON());
        return { wide, tall, captionY: text.getBoundingClientRect().y };
    });
    expect(wide.width / wide.height).toBeCloseTo(1.5, 1);
    expect(tall.width / tall.height).toBeCloseTo(2 / 3, 1);
    expect(wide.width).toBeCloseTo(112, 0);
    expect(tall.height).toBeCloseTo(112, 0);
    expect(Math.abs(wide.right - tall.right)).toBeLessThan(1);
    expect(wide.bottom).toBeLessThan(tall.top);
    expect(captionY).toBeLessThan(Math.min(wide.y, tall.y));
    if (!mobile) {
        await tiles.first().hover();
        await expect(tiles.first().locator('img')).toHaveCSS('filter', 'brightness(0.9)');
    }
    await messenger.screenshot({ path: testInfo.outputPath('chat-thumbnails.png'), scale: 'css' });

    try {
        await tiles.first().click();
        const spinner = photos.first().getByRole('status', { name: '원본 사진을 불러오는 중' });
        await expect(spinner).toBeVisible();
        await expect(page.locator('.reserve-image-preview img')).toHaveCount(0);
        await expect.poll(() => spinner.locator('circle').last().evaluate(node =>
            Number.parseFloat(getComputedStyle(node).strokeDasharray))).toBeGreaterThan(20);
        await messenger.screenshot({ path: testInfo.outputPath('chat-thumbnail-loading.png'), scale: 'css' });
    } finally { release(); }
    const enlarged = page.locator('.reserve-image-preview img');
    await expect(enlarged).toBeVisible();
    await expect.poll(() => enlarged.evaluate(element => element.naturalWidth)).toBe(900);
    await expect.poll(async () => (await enlarged.boundingBox())?.width ?? 0).toBeGreaterThan(wide.width * 3);
    await page.screenshot({ path: testInfo.outputPath('chat-full-size.png'), scale: 'css', animations: 'disabled' });
    await page.keyboard.press('Escape');
    await expect(enlarged).not.toBeVisible();
    await tiles.first().click();
    await expect(enlarged).toBeVisible();
    expect(originals).toEqual(['/api/chat/images/81']);
    expect(checks).toContain('/api/chat/images/81');
});
test('message actions center grouped short bubbles and keep tall bubbles bottom aligned', async ({ page }, testInfo) => {
    await mockApi(page, account, [{ roomId: 1, type: 'SUPPORT', viewerRole: 'MEMBER', lastMessagePreview: '감사합니다' }]);
    await page.route('**/api/chat/support/open', route => ok(route, {
        roomId: 1, type: 'SUPPORT', viewerRole: 'MEMBER', canSend: true, messages: [
            { id: 11, senderRole: 'MEMBER', canRetract: true, content: '확인했습니다', createdAt: '2026-09-15T10:00:00' },
            { id: 12, senderRole: 'MEMBER', canRetract: true, content: '감사합니다', createdAt: '2026-09-15T10:01:00' },
            { id: 13, senderRole: 'ADMIN', content: '상대방 안내입니다.', createdAt: '2026-09-15T10:02:00' },
            { id: 14, senderRole: 'MEMBER', canRetract: true, content: '여러 줄 안내입니다.\n두 번째 줄입니다.\n마지막 줄입니다.', createdAt: '2026-09-15T10:03:00' },
        ],
    }));
    if (testInfo.project.name === 'mobile-chromium') await page.goto('/messages');
    else {
        await page.goto('/');
        await page.getByRole('button', { name: '메시지 열기' }).click();
    }
    await page.getByRole('navigation', { name: '메신저 화면' }).getByRole('button', { name: '대화', exact: true }).click();
    await supportConversation(page).click();
    for (const content of ['확인했습니다', '감사합니다']) {
        const row = page.locator('.reserve-chat-message-row').filter({ has: page.getByText(content, { exact: true }) });
        const button = row.getByRole('button', { name: '메시지 관리' });
        await expect(button).toBeVisible();
        if (testInfo.project.name === 'chromium') await row.hover();
        const buttonBox = await button.boundingBox();
        const bubbleBox = await row.locator('.reserve-chat-bubble-group > div').boundingBox();
        expect(buttonBox.height).toBe(44);
        expect(Math.abs(buttonBox.y + buttonBox.height / 2 - bubbleBox.y - bubbleBox.height / 2)).toBeLessThan(1);
        const iconBox = await button.locator('svg').boundingBox();
        expect(Math.abs(iconBox.y + iconBox.height / 2 - bubbleBox.y - bubbleBox.height / 2)).toBeLessThan(1);
        expect(await button.evaluate(el => {
            const visual = getComputedStyle(el, '::before');
            return { width: visual.width, height: visual.height };
        })).toEqual({ width: '32px', height: '32px' });
    }
    const tallRow = page.locator('.reserve-chat-message-row').filter({ has: page.getByText('여러 줄 안내입니다.', { exact: false }) });
    const tallButton = tallRow.getByRole('button', { name: '메시지 관리' });
    const tallButtonBox = await tallButton.boundingBox();
    const tallBubbleBox = await tallRow.locator('.reserve-chat-bubble-group > div').boundingBox();
    expect(tallBubbleBox.height).toBeGreaterThan(44);
    expect(Math.abs(tallButtonBox.y + tallButtonBox.height - tallBubbleBox.y - tallBubbleBox.height)).toBeLessThan(1);
    const finalOwnRow = page.locator('.reserve-chat-message-row').filter({ has: page.getByText('감사합니다', { exact: true }) });
    const finalButton = finalOwnRow.getByRole('button', { name: '메시지 관리' });
    await expect(finalOwnRow.locator('.reserve-chat-message-time')).toHaveText('10:01');
    if (testInfo.project.name === 'chromium') await finalOwnRow.hover();
    else await finalButton.focus();
    await page.locator('.reserve-messenger').screenshot({ path: testInfo.outputPath('chat-grouped-actions-aligned.png') });
    await finalButton.click();
    await expect(finalButton).toHaveAttribute('aria-expanded', 'true');
    await expect(finalOwnRow.locator('.reserve-chat-message-time')).toHaveCSS('visibility',
        testInfo.project.name === 'chromium' ? 'hidden' : 'visible');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

const account = { id: 41, name: '테스트 고객', email: 'identity@example.test', role: 'USER', termsAgreed: true };
const pageOf = (rows) => ({ content: rows, page: { number: 0, totalElements: rows.length, totalPages: 1 } });
const ok = (route, data) => route.fulfill({ json: { success: true, data } });
const supportConversation = page => page.getByRole('complementary', { name: '대화 목록' })
    .getByRole('button', { name: /^RESERVE 고객지원(?! 대화 메뉴)(?:\s|$)/ });

test('assistant renders streamed replies and preserves a JSON rejection', { tag: '@release-smoke' }, async ({ page }, testInfo) => {
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'no-preference' });
    await mockApi(page, { ...account, role: 'ADMIN' }, []);
    await page.route(/\/api\/(?:v1\/)?ai\/status$/, route => ok(route, { available: true, providerName: 'OpenAI', pilot: true }));
    const reply = '공개 안내를 찾아봤지만 이 부분은 확인할 수 없어요.';
    const denied = '같은 요청을 처리하고 있어요. 응답이 도착할 때까지 기다려주세요.';
    await page.route(/\/api\/(?:v1\/)?ai\/turns\/stream$/, route => {
        if (route.request().postDataJSON().question === '다른 문의도 확인해 주세요.') {
            return route.fulfill({ status: 409, json: { success: false, message: denied, data: { code: 'TURN_RUNNING' } } });
        }
        return route.fulfill({ contentType: 'application/x-ndjson;charset=UTF-8',
            body: JSON.stringify({ type: 'done', result: { message: reply } }) + '\n' });
    });
    if (testInfo.project.name === 'mobile-chromium') await page.goto('/messages');
    else {
        await page.goto('/?region=all');
        await expect(page.getByRole('button', { name: '내 계정 메뉴 열기' })).toBeVisible();
        await page.getByRole('button', { name: '메시지 열기' }).click();
        const panel = page.getByRole('dialog', { name: '메시지' });
        await expect(panel).toHaveCSS('animation-name', 'reserve-chat-in');
        await expect(panel).toHaveCSS('animation-duration', '0.32s');
        await expect(panel).toHaveCSS('opacity', '1');
        await expect(panel.getByRole('button', { name: '메시지 닫기', exact: true })).toHaveCSS('border-width', '0px');
    }
    const entry = page.getByRole('button', { name: 'AI 도우미', exact: true });
    await expect(entry).toBeVisible();
    await expect(entry).toHaveCSS('overflow', 'hidden');
    const homeActions = page.locator('.reserve-messenger-welcome .reserve-action-pair > button');
    await expect(homeActions).toHaveCount(2);
    const [support, ai] = await homeActions.evaluateAll(nodes => nodes.map(node => ({
        left: node.offsetLeft, top: node.offsetTop, width: node.offsetWidth,
        fits: node.scrollWidth <= node.clientWidth + 1,
    })));
    expect(support.top).toBe(ai.top);
    expect(support.left + support.width).toBeLessThan(ai.left);
    expect(Math.abs(support.width - ai.width)).toBeLessThanOrEqual(1);
    expect(support.fits && ai.fits).toBe(true);
    await expectMovingAssistantGradient(entry);
    const outgoing = await entry.evaluate(button => {
        const home = button.closest('.reserve-messenger-home');
        button.click();
        return home.inert && home.getAnimations().some(animation => animation.pending || animation.playState === 'running');
    });
    expect(outgoing).toBe(true);
    const assistant = page.getByRole('region', { name: 'AI 도우미' });
    await expect(assistant).toBeVisible();
    await expectMovingAssistantGradient(assistant);
    await expect(assistant.getByText('질문은 OpenAI에서 처리해요.')).toHaveCount(0);
    await expect(assistant.locator('.reserve-messenger-composer-wrap')).toHaveCSS('border-top-width', '0px');
    const input = page.getByRole('textbox', { name: 'AI 도우미에게 질문' });
    const send = page.getByRole('button', { name: 'AI로 질문 보내기' });
    const log = page.getByRole('log', { name: 'AI 도우미 대화' });
    await expect(log).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    const composer = assistant.locator('.reserve-chat-composer');
    await expect(composer).toHaveCSS('height', '54px');
    await expect(composer.getByRole('button', { name: /답변 방식/ })).toBeVisible();
    await input.fill('첫 줄\n둘째 줄');
    await expect(composer).toHaveAttribute('data-expanded', '');
    await input.fill('별도 검토 수수료가 있나요?');
    await expect(composer).not.toHaveAttribute('data-expanded');
    await send.click();
    await expect(log.getByText(reply, { exact: true })).toBeVisible();
    const question = log.getByText('별도 검토 수수료가 있나요?', { exact: true });
    await expect(question).toHaveCSS('padding', '9px 13px');
    await expect(question).toHaveCSS('border-start-start-radius', '14px');
    await input.fill('다른 문의도 확인해 주세요.');
    await send.click();
    await expect(log.getByText(denied, { exact: true })).toBeVisible();
    const back = assistant.getByRole('button', { name: '메시지 홈으로 돌아가기' });
    await back.click();
    await expect(entry).toBeFocused();

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await entry.click();
    await expect(assistant).toBeVisible();
    const reduced = await assistant.evaluate(section => getComputedStyle(section, '::before').animationName);
    expect(reduced).toBe('none');
});

async function expectMovingAssistantGradient(locator) {
    await expect(locator).toHaveCSS('position', 'relative');
    await expect(locator).toHaveCSS('isolation', 'isolate');
    const gradient = await locator.evaluate(element => {
        const pseudo = () => getComputedStyle(element, '::before');
        const style = pseudo();
        const widthDifference = Math.abs(Number.parseFloat(style.width) - element.clientWidth);
        const heightDifference = Math.abs(Number.parseFloat(style.height) - element.clientHeight);
        const hasGradient = style.backgroundImage.includes('radial-gradient(');
        const animation = element.getAnimations({ subtree: true }).find(item => item.animationName === 'reserve-ai-mist');
        if (!animation) return { widthDifference, heightDifference, hasGradient, moves: false };
        const originalTime = animation.currentTime;
        animation.currentTime = 0;
        const start = pseudo().backgroundPosition;
        animation.currentTime = animation.effect.getTiming().duration / 2;
        const middle = pseudo().backgroundPosition;
        animation.currentTime = originalTime;
        return { widthDifference, heightDifference, hasGradient, moves: start !== middle };
    });
    expect(gradient).toMatchObject({ hasGradient: true, moves: true });
    expect(gradient.widthDifference).toBeLessThanOrEqual(1);
    expect(gradient.heightDifference).toBeLessThanOrEqual(1);
}

async function mockApi(page, user, memberRows, ownerRows = []) {
    await page.route('**/api/**', async route => {
        const { pathname, searchParams } = new URL(route.request().url());
        const path = canonicalApiPath(pathname);
        if (!path.startsWith('/api/')) return route.continue();
        if (path === '/api/auth/session') { return route.fulfill({ json: { success: true, data: { member: user, refreshPossible: false } } }); }
        if (path === '/api/member/me') return ok(route, user);
        if (path === '/api/chat/unread' && searchParams.get('split') === 'true') {
            return ok(route, { messages: 0, notifications: 0 });
        }
        if (path === '/api/chat/unread' || path === '/api/chat/my/unread') return ok(route, 0);
        if (path === '/api/chat/conversations') return ok(route, pageOf(memberRows));
        if (path === '/api/chat/store-inbox') return ok(route, pageOf(ownerRows));
        if (/^\/api\/chat\/rooms\/\d+\/messages$/.test(path)) return ok(route, []);
        if (/^\/api\/chat\/rooms\/\d+\/retractions$/.test(path)) return ok(route, { messages: [], nextRevision: 0, hasMore: false });
        if (/^\/api\/chat\/rooms\/\d+\/read$/.test(path)) return ok(route, null);
        if (path === '/api/chat/support/open') {
            await new Promise(resolve => setTimeout(resolve, 100));
            return ok(route, {
                roomId: 1, type: 'SUPPORT', title: 'RESERVE 고객지원',
                counterpartName: '한재은', counterpartProfileImage: 'https://example.test/admin.png',
                viewerRole: 'MEMBER', canSend: true, messages: [
                    { id: 11, senderRole: 'MEMBER', canRetract: true, content: '문의합니다', createdAt: '2026-09-15T10:00:00' },
                    { id: 12, senderRole: 'ADMIN', canRetract: false, senderName: '한재은', content: '확인했습니다', createdAt: '2026-09-15T10:01:00' },
                ],
            });
        }
        if (path === '/api/notices/highlights') return ok(route, []);
        return ok(route, pageOf([]));
    });
}

test.beforeEach(async ({ page, context }) => {
    await context.clearCookies();
    await page.addInitScript(() => {
        // 같은 출처의 하위 프레임에서도 지우면 열린 페이지의 세션 변경 신호가 된다.
        if (window !== window.top) return;
        window.localStorage.clear();
        window.sessionStorage.clear();
    });
});

test('neutral hidden-conversation controls keep touch clear and keyboard focus visible', async ({ page }, testInfo) => {
    await mockApi(page, account, []);
    await page.goto('/');
    await page.getByRole('button', { name: '메시지 열기' }).click();
    await expect(page.locator('.reserve-messenger-brand-cover img')).toHaveAttribute('src', /\/images\/messenger-cover-light\.png\?v=[a-f0-9]{12}$/);
    await page.getByRole('navigation', { name: '메신저 화면' }).getByRole('button', { name: '대화' }).click();
    const toggle = page.locator('.reserve-messenger-list-actions button[aria-pressed]');
    await expect(toggle).toHaveAccessibleName('숨긴 대화 보기');
    const refresh = page.getByRole('button', { name: '대화 목록 새로고침' });
    const neutralColor = await refresh.evaluate(el => getComputedStyle(el).color);
    if (testInfo.project.name === 'mobile-chromium') await toggle.tap();
    else {
        await toggle.hover();
        await expect.poll(() => toggle.evaluate(element => {
            const surface = getComputedStyle(element, '::before');
            return { background: surface.backgroundColor, opacity: surface.opacity, radius: surface.borderRadius };
        })).toEqual({ background: 'rgb(249, 250, 251)', opacity: '1', radius: '10px' });
        await toggle.click();
        await page.mouse.move(0, 0);
    }
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expect(toggle).toHaveAccessibleName('일반 대화 보기');
    await expect(toggle).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect.poll(() => toggle.evaluate(element => getComputedStyle(element, '::before').opacity)).toBe('0');
    await expect(toggle).toHaveCSS('color', neutralColor);
    if (testInfo.project.name === 'mobile-chromium') {
        await expect(toggle).toHaveCSS('outline-style', 'none');
        await refresh.tap();
        await expect(refresh).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    } else {
        await page.keyboard.press('Tab');
        await toggle.focus();
        await expect(toggle).toHaveCSS('outline-style', 'solid');
        await page.keyboard.press('Enter');
        await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    }
});

test('launcher unread badge moves with the logo on hover and press', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await mockApi(page, account, []);
    await page.route(url => url.pathname === '/api/chat/unread' && url.searchParams.get('split') === 'true',
        route => ok(route, { messages: 1, notifications: 1 }));
    await page.goto('/');
    const launcher = page.getByRole('button', { name: '메시지, 읽지 않은 메시지 2개 열기' });
    const wrapper = page.locator('.reserve-messenger-launcher-wrap');
    const badge = wrapper.locator('.ant-badge-count');
    await expect(badge).toHaveText('2');
    await expect.poll(() => badge.evaluate(el => el.getAnimations({ subtree: true }).some(animation => animation.playState === 'running'))).toBe(false);
    const beforeLogo = await launcher.boundingBox();
    const beforeBadge = await badge.boundingBox();
    await launcher.hover();
    await expect(wrapper).toHaveCSS('transform', 'matrix(1, 0, 0, 1, 0, -2)');
    const hoveredLogo = await launcher.boundingBox();
    const hoveredBadge = await badge.boundingBox();
    expect(hoveredLogo.y - beforeLogo.y).toBeCloseTo(-2, 1);
    expect(hoveredBadge.y - beforeBadge.y).toBeCloseTo(-2, 1);
    await expect(launcher).toHaveCSS('transform', 'none');
    try {
        await page.mouse.down();
        await expect(wrapper).toHaveCSS('transform', 'matrix(0.93, 0, 0, 0.93, 0, 0)');
        expect((await launcher.boundingBox()).width / beforeLogo.width).toBeCloseTo(0.93, 2);
        expect((await badge.boundingBox()).width / beforeBadge.width).toBeCloseTo(0.93, 2);
    } finally {
        await page.mouse.move(0, 0);
        await page.mouse.up();
    }
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await launcher.hover();
    await expect(wrapper).toHaveCSS('transform', 'none');
});

test('thread entry uses the same calm easing and duration as returning to the list', async ({ page }, testInfo) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await mockApi(page, account, [{ roomId: 1, type: 'SUPPORT', viewerRole: 'MEMBER', lastMessagePreview: '모션 확인' }]);
    await page.addInitScript(() => {
        window.__threadMotion = [];
        window.__threadHeights = [];
        window.__listMotion = [];
        document.addEventListener('animationstart', event => {
            const isThread = event.target.matches('.reserve-messenger-thread');
            const isList = event.target.matches('.reserve-messenger-list');
            if (!isThread && !isList) return;
            const style = getComputedStyle(event.target);
            const motion = { name: event.animationName, duration: style.animationDuration, easing: style.animationTimingFunction, direction: style.animationDirection };
            if (isThread) {
                window.__threadMotion.push(motion);
                const sample = () => {
                    if (!event.target.isConnected) return;
                    window.__threadHeights.push(event.target.clientHeight);
                    if (event.target.getAnimations().some(animation => animation.playState === 'running')) requestAnimationFrame(sample);
                };
                requestAnimationFrame(sample);
            }
            else {
                const animation = event.target.getAnimations().find(item => item.animationName === event.animationName);
                window.__listMotion.push({ ...motion, finalOpacity: animation?.effect.getKeyframes().at(-1).opacity });
            }
        });
    });
    if (testInfo.project.name === 'mobile-chromium') await page.goto('/messages');
    else {
        await page.goto('/');
        await page.getByRole('button', { name: '메시지 열기' }).click();
    }
    await page.getByRole('navigation', { name: '메신저 화면' }).getByRole('button', { name: '대화', exact: true }).click();
    await supportConversation(page).click();
    await expect.poll(() => page.evaluate(() => window.__threadMotion.some(event => event.name === 'reserve-messenger-thread-in'))).toBe(true);
    await expect(page.locator('.reserve-messenger')).not.toHaveClass(/is-opening-thread/);
    await expect(page.locator('.reserve-messenger-list')).toHaveCount(0);
    const threadHeight = await page.locator('.reserve-messenger-thread').evaluate(element => element.clientHeight);
    const enteringHeights = await page.evaluate(() => window.__threadHeights);
    expect(enteringHeights).toEqual(enteringHeights.map(() => threadHeight));
    await page.getByRole('button', { name: '대화 목록으로 돌아가기' }).click();
    await expect(supportConversation(page)).toBeVisible();
    await expect(page.locator('.reserve-messenger')).not.toHaveClass(/is-returning-to-list/);
    const heights = await page.evaluate(() => window.__threadHeights);
    expect(heights.length).toBeGreaterThan(2);
    expect(heights).toEqual(heights.map(() => threadHeight));
    const motions = await page.evaluate(() => window.__threadMotion);
    expect(motions).toEqual([
        { name: 'reserve-messenger-thread-in', duration: '0.26s', easing: 'cubic-bezier(0.4, 0, 0.2, 1)', direction: 'normal' },
        { name: 'reserve-messenger-thread-back-out', duration: '0.26s', easing: 'cubic-bezier(0.4, 0, 0.2, 1)', direction: 'normal' },
    ]);
    expect(await page.evaluate(() => window.__listMotion.filter(event => event.name === 'reserve-messenger-list-out'))).toEqual([
        { name: 'reserve-messenger-list-out', duration: '0.26s', easing: 'cubic-bezier(0.22, 1, 0.36, 1)', direction: 'normal', finalOpacity: '0' },
    ]);
});

test('composer keeps neutral controls and scopes retraction and private deletion', async ({ page }, testInfo) => {
    await mockApi(page, account, [{ roomId: 1, type: 'SUPPORT', viewerRole: 'MEMBER', lastMessagePreview: '문의합니다' }]);
    let retracts = 0;
    let hides = 0;
    await page.route('**/api/chat/rooms/1/messages/11/retract', route => {
        retracts++;
        expect(route.request().method()).toBe('POST');
        return ok(route, { id: 11, senderRole: 'MEMBER', canRetract: false, content: '전송이 취소된 메시지입니다.', retracted: true, retractionRevision: 1 });
    });
    await page.route('**/api/chat/rooms/1/messages/12/hide', route => {
        hides++;
        expect(route.request().method()).toBe('POST');
        return ok(route, { id: 12, senderRole: 'ADMIN', hidden: true, content: null, imageUrl: null });
    });
    if (testInfo.project.name === 'mobile-chromium') await page.goto('/messages');
    else {
        await page.goto('/');
        await page.getByRole('button', { name: '메시지 열기' }).click();
    }
    await page.getByRole('navigation', { name: '메신저 화면' }).getByRole('button', { name: '대화', exact: true }).click();
    await supportConversation(page).click();
    const input = page.getByRole('textbox', { name: '메시지 입력' });
    await expect(input).toBeVisible();
    await expect(page.locator('.reserve-messenger-thread-body')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    await page.getByRole('button', { name: '채팅 입력 도구' }).click();
    await page.getByRole('menuitem', { name: '이모지 선택', exact: true }).click();
    await page.getByRole('searchbox', { name: '이모지 검색' }).fill('coffee');
    await page.getByRole('button', { name: '커피 ☕' }).click();
    await expect(input).toHaveValue('☕');
    const send = page.getByRole('button', { name: '보내기', exact: true });
    const sendSurface = () => send.evaluate(element => {
        const surface = getComputedStyle(element, '::before');
        return { background: surface.backgroundColor, opacity: surface.opacity, width: surface.width, height: surface.height };
    });
    const neutralSendSurface = { background: 'rgb(242, 244, 246)', width: '32px', height: '32px' };
    await expect.poll(sendSurface).toEqual({ ...neutralSendSurface, opacity: '0' });
    await input.press('Tab');
    await expect(page.getByRole('button', { name: '채팅 입력 도구' })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(send).toBeFocused();
    await expect.poll(sendSurface).toEqual({ ...neutralSendSurface, opacity: '1' });
    await expect(page.getByRole('button', { name: '메시지 관리' })).toHaveCount(2);
    const ownRow = page.locator('.reserve-chat-message-row').filter({ has: page.getByText('문의합니다', { exact: true }) });
    const messageMenu = ownRow.getByRole('button', { name: '메시지 관리' });
    await expect(messageMenu).toHaveCSS('width', '44px');
    await expect(messageMenu).toHaveCSS('height', '44px');
    const row = messageMenu.locator('xpath=ancestor::*[contains(@class,"reserve-chat-message-row")]');
    const shortBubble = row.getByText('문의합니다', { exact: true });
    const menuBox = await messageMenu.boundingBox();
    const bubbleBox = await shortBubble.boundingBox();
    expect(Math.abs(menuBox.y + menuBox.height / 2 - bubbleBox.y - bubbleBox.height / 2)).toBeLessThan(1);
    if (testInfo.project.name === 'chromium') {
        await ownRow.hover();
        await messageMenu.hover();
        expect(await messageMenu.evaluate(element => {
            const visibleBox = getComputedStyle(element, '::before');
            return { width: visibleBox.width, height: visibleBox.height, background: visibleBox.backgroundColor };
        })).toEqual({ width: '32px', height: '32px', background: 'rgb(249, 250, 251)' });
        await expect(messageMenu).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    }
    await page.locator('.reserve-messenger').screenshot({ path: testInfo.outputPath('chat-actions-aligned.png') });
    await messageMenu.click();
    await expect(page.getByRole('menuitem', { name: '나에게만 삭제' })).toBeVisible();
    const retractMenuItem = page.getByRole('menuitem', { name: '전송 취소' });
    await expect(retractMenuItem).toBeVisible();
    // 메뉴 항목 대신 팝업 부모의 AntD 애니메이션 완료를 기다린다.
    await expect.poll(() => retractMenuItem.evaluate(element => {
        const popup = element.closest('.ant-dropdown');
        return popup && getComputedStyle(popup).opacity === '1'
            && popup.getAnimations({ subtree: true }).every(animation => ['finished', 'idle'].includes(animation.playState));
    })).toBe(true);
    await retractMenuItem.click();
    const retractDialog = page.getByRole('dialog', { name: '메시지 전송을 취소할까요?' });
    await expect(retractDialog).toBeVisible();
    await retractDialog.getByRole('button', { name: '전송 취소', exact: true }).click();
    await expect(page.locator('.reserve-chat-bubble-group')).toContainText(['전송이 취소된 메시지입니다.', '확인했습니다']);
    await expect(page.getByRole('button', { name: '메시지 관리' })).toHaveCount(2);
    expect(retracts).toBe(1);
    await expect(page.getByRole('dialog', { name: '메시지 전송을 취소할까요?' })).not.toBeVisible();
    await expect(page.locator('.reserve-messenger')).not.toContainText('문의합니다');
    const incomingRow = page.locator('.reserve-chat-message-row').filter({ has: page.getByText('확인했습니다', { exact: true }) });
    if (testInfo.project.name === 'chromium') await incomingRow.hover();
    await incomingRow.getByRole('button', { name: '메시지 관리' }).click();
    await expect(page.getByRole('menuitem', { name: '전송 취소' })).toHaveCount(0);
    const hideMenuItem = page.getByRole('menuitem', { name: '나에게만 삭제' });
    await expect(hideMenuItem).toBeVisible();
    await expect.poll(() => hideMenuItem.evaluate(element => {
        const popup = element.closest('.ant-dropdown');
        return popup && getComputedStyle(popup).opacity === '1'
            && popup.getAnimations({ subtree: true }).every(animation => ['finished', 'idle'].includes(animation.playState));
    })).toBe(true);
    await hideMenuItem.click();
    const hideDialog = page.getByRole('dialog', { name: '이 메시지를 나에게만 삭제할까요?' });
    await expect(hideDialog).toContainText('상대방 대화와 신고·분쟁 검토 원본은 유지');
    await hideDialog.getByRole('button', { name: '나에게만 삭제', exact: true }).click();
    await expect(page.locator('.reserve-messenger')).not.toContainText('확인했습니다');
    await expect(page.locator('.reserve-messenger')).toContainText('전송이 취소된 메시지입니다.');
    await expect(page.getByRole('button', { name: '메시지 관리' })).toHaveCount(1);
    expect(hides).toBe(1);
    expect(retracts).toBe(1);
    await page.locator('.reserve-messenger').screenshot({ path: testInfo.outputPath('chat-composer-light.png') });
    await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
    await expect(page.locator('.reserve-messenger-thread-body')).not.toHaveCSS('background-color', 'rgb(255, 255, 255)');
    await page.locator('.reserve-messenger').screenshot({ path: testInfo.outputPath('chat-composer-dark.png') });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('composer reserves both disabled tools while thread and image settings load', async ({ page }, testInfo) => {
    await mockApi(page, account, [{ roomId: 1, type: 'SUPPORT', viewerRole: 'MEMBER', lastMessagePreview: '문의합니다' }]);
    let releaseThread;
    let releaseImage;
    const threadHeld = new Promise(resolve => { releaseThread = resolve; });
    const imageHeld = new Promise(resolve => { releaseImage = resolve; });
    await page.route('**/api/chat/support/open', async route => {
        await threadHeld;
        return ok(route, { roomId: 1, type: 'SUPPORT', viewerRole: 'MEMBER', canSend: true, messages: [] });
    });
    await page.route('**/api/chat/images/config', async route => {
        await imageHeld;
        return ok(route, { enabled: true });
    });
    try {
        if (testInfo.project.name === 'mobile-chromium') await page.goto('/messages');
        else {
            await page.goto('/');
            await page.getByRole('button', { name: '메시지 열기' }).click();
        }
        await page.getByRole('navigation', { name: '메신저 화면' }).getByRole('button', { name: '대화', exact: true }).click();
        await supportConversation(page).click();
        const tools = page.getByRole('button', { name: '채팅 입력 도구' });
        const photo = page.getByLabel('첨부할 사진 선택');
        const input = page.getByRole('textbox', { name: '메시지 입력' });
        await expect(page.getByRole('status', { name: '대화를 불러오는 중' })).toBeVisible();
        await expect(tools).toBeVisible();
        await expect(tools).toBeDisabled();
        await expect(input).toBeDisabled();
        const toolsX = (await tools.boundingBox()).x;
        await page.locator('.reserve-messenger').screenshot({ path: testInfo.outputPath('chat-composer-loading.png') });
        releaseThread();
        await expect(input).toBeEnabled();
        await expect(tools).toBeEnabled();
        await expect(photo).toBeDisabled();
        releaseImage();
        await expect(photo).toBeEnabled();
        expect((await tools.boundingBox()).x).toBeCloseTo(toolsX, 1);
        await page.locator('.reserve-messenger').screenshot({ path: testInfo.outputPath('chat-composer-ready.png') });
    } finally {
        releaseThread();
        releaseImage();
    }
});

test('support title stays branded before and after loading; rows show latest message', async ({ page }) => {
    await mockApi(page, account, [
        { roomId: 1, type: 'SUPPORT', counterpartName: '한재은', viewerRole: 'MEMBER',
            lastMessagePreview: '확인했습니다', lastMessageAt: '2026-09-15T10:01:00', unread: 0 },
        { roomId: 2, type: 'STORE', storeId: 12, storeName: '스케줄 청담', counterpartName: '가게 주인',
            viewerRole: 'MEMBER', lastMessagePreview: '예약 가능합니다', unread: 0 },
    ]);
    await page.goto('/');
    await page.getByRole('button', { name: '메시지 열기' }).click();
    await page.getByRole('navigation', { name: '메신저 화면' }).getByRole('button', { name: '대화' }).click();

    const rows = page.locator('.reserve-messenger-row');
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(0)).toContainText('RESERVE 알림');
    const support = rows.nth(1);
    const store = rows.nth(2);
    await expect(support).toContainText('RESERVE 고객지원');
    await expect(support).toContainText('확인했습니다');
    await expect(support).not.toContainText('한재은');
    await expect(store).toContainText('스케줄 청담');
    await expect(store).toContainText('예약 가능합니다');
    await expect(store).not.toContainText('가게 주인');
    await expect(page.locator('.reserve-messenger-row-subtitle')).toHaveCount(0);

    await support.click();
    const title = page.locator('#reserve-messenger-thread-title');
    await expect(title).toHaveText('RESERVE 고객지원');
    await expect(page.locator('.reserve-chat-sender-name')).toHaveText('RESERVE 고객지원');
    await expect(page.locator('.reserve-messenger')).not.toContainText('한재은');
});

test('owner inbox uses the customer name while the member side uses the store name', async ({ page }) => {
    await mockApi(page, { ...account, role: 'BUSINESS' }, [
        { roomId: 2, type: 'STORE', storeId: 12, storeName: '스케줄 청담', counterpartName: '가게 주인',
            viewerRole: 'MEMBER', lastMessagePreview: '예약 가능합니다', unread: 0 },
    ], [
        { roomId: 3, type: 'STORE', storeId: 12, storeName: '스케줄 청담', counterpartName: '문의 고객',
            viewerRole: 'OWNER', lastMessagePreview: '몇 시까지 하나요?', unread: 0 },
    ]);
    await page.goto('/');
    await page.getByRole('button', { name: '메시지 열기' }).click();
    await page.getByRole('navigation', { name: '메신저 화면' }).getByRole('button', { name: '대화' }).click();

    const rows = page.locator('.reserve-messenger-row');
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(0)).toContainText('RESERVE 알림');
    const member = rows.nth(1);
    const owner = rows.nth(2);
    await expect(member).toContainText('스케줄 청담');
    await expect(member).not.toContainText('가게 주인');
    await expect(owner).toContainText('문의 고객');
    await expect(owner).toContainText('몇 시까지 하나요?');
    await expect(owner).not.toContainText('스케줄 청담');
});

test('photo captions stay above the image in narrow chat bubbles', async ({ page }, testInfo) => {
    await mockApi(page, account, [{ roomId: 1, type: 'SUPPORT', viewerRole: 'MEMBER', lastMessagePreview: '릴리스 검증용' }]);
    const png = readFileSync(new URL('../public/icons/RESERVE_logo.png', import.meta.url));
    await page.route('**/api/chat/support/open', route => ok(route, {
        roomId: 1, type: 'SUPPORT', title: 'RESERVE 고객지원', viewerRole: 'MEMBER', canSend: true,
        messages: [{ id: 33, senderRole: 'MEMBER', content: '릴리스 검증용', imageUrl: '/api/chat/images/33', imageWidth: 512, imageHeight: 512 }],
    }));
    await page.route('**/api/chat/images/33', route => route.fulfill({ contentType: 'image/png', body: png }));
    if (testInfo.project.name === 'mobile-chromium') await page.goto('/messages');
    else {
        await page.goto('/');
        await page.getByRole('button', { name: '메시지 열기' }).click();
    }
    await page.getByRole('navigation', { name: '메신저 화면' }).getByRole('button', { name: '대화', exact: true }).click();
    await supportConversation(page).click();
    const photo = page.getByAltText('대화에 첨부한 사진');
    await expect(photo).toBeVisible();
    await expect(photo).toHaveJSProperty('naturalWidth', 512);
    const imageBox = await photo.boundingBox();
    const captionSurface = page.locator('.reserve-chat-message-bubble')
        .filter({ has: page.getByText('릴리스 검증용', { exact: true }) });
    const captionBox = await captionSurface.boundingBox();
    expect(captionBox.y + captionBox.height).toBeLessThan(imageBox.y);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('photo-only messages use multipart upload and an authenticated preview', async ({ page }, testInfo) => {
    await mockApi(page, account, [{ roomId: 1, type: 'SUPPORT', viewerRole: 'MEMBER', lastMessagePreview: '사진 문의' }]);
    const png = readFileSync(new URL('../../docs/images/store-detail.png', import.meta.url));
    let upload;
    await page.route('**/api/chat/images/config', route => ok(route, { enabled: true, maxBytes: 8388608 }));
    await page.route('**/api/chat/rooms/1/images', route => {
        upload = route.request();
        return ok(route, { id: 33, senderRole: 'MEMBER', content: '', imageUrl: '/api/chat/images/33', imageWidth: 1600, imageHeight: 900 });
    });
    await page.route('**/api/chat/images/33', route => route.fulfill({ contentType: 'image/png', body: png }));
    await page.goto('/');
    await page.getByRole('button', { name: '메시지 열기' }).click();
    await page.getByRole('navigation', { name: '메신저 화면' }).getByRole('button', { name: '대화' }).click();
    await supportConversation(page).click();
    await expect(page.getByLabel('첨부할 사진 선택')).toBeEnabled();
    await page.getByLabel('첨부할 사진 선택').setInputFiles({ name: 'test.png', mimeType: 'image/png', buffer: png });
    const draft = page.locator('.reserve-chat-draft-photo');
    await expect(draft.getByAltText('첨부 사진')).toBeVisible();
    await expect(draft.getByRole('button', { name: '첨부 사진 크게 보기' })).toBeAttached();
    await page.getByRole('button', { name: '보내기', exact: true }).click();
    const photo = page.getByAltText('대화에 첨부한 사진');
    await expect(photo).toBeVisible();
    await expect(photo).toHaveJSProperty('naturalWidth', 1600);
    expect((await photo.boundingBox()).width).toBeLessThanOrEqual(112);
    expect(await photo.getAttribute('src')).toMatch(/^blob:/);
    expect(upload.method()).toBe('POST');
    expect(upload.headers()['content-type']).toContain('multipart/form-data; boundary=');
    expect(upload.postData()).toContain('name="clientMessageId"');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath('chat-photo.png') });
    await page.getByRole('button', { name: '사진 크게 보기', exact: true }).click();
    const expanded = page.locator('.ant-image-preview-img');
    await expect(expanded).toBeVisible();
    await expect(expanded).toHaveJSProperty('naturalWidth', 1600);
    expect(await expanded.getAttribute('src')).toMatch(/^blob:/);
    await page.keyboard.press('Escape');
    await expect(expanded).not.toBeVisible();
    await expect(photo).toBeVisible();
    await page.getByRole('button', { name: '사진 크게 보기', exact: true }).focus();
    await page.keyboard.press('Enter');
    await expect(expanded).toBeVisible();
    await expect(page.locator('.reserve-image-preview')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(expanded).not.toBeVisible();
});
