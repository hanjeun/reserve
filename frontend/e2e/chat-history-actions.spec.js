import { expect, test as base } from './fixtures/releaseTest.js';
import { collectBrowserDiagnostics } from './fixtures/browser-diagnostics.js';
import { canonicalApiPath } from '../src/api/apiVersion.js';
import { Buffer } from 'node:buffer';

const memberId = 73;
const room = { roomId: 46, type: 'SUPPORT', viewerRole: 'MEMBER' };
const previous = '지난 문의를 확인해 주세요.';
const question = '이용안내는 어디서 읽어요?';
const empty = '대화 내용이 없어요.';
const roomPath = '/api/chat/rooms/46';
const pageOf = content => ({ content, page: { number: 0, totalElements: content.length, totalPages: 1 } });
const button = (root, name) => root.getByRole('button', { name, exact: true });
const title = leave => leave ? '채팅방에서 나갈까요?' : 'AI 대화 내용을 삭제할까요?';
const failure = leave => leave ? '채팅방에서 나가지 못했어요. 다시 시도해주세요.' : '대화를 지우지 못했어요. 다시 시도해주세요.';

const test = base.extend({
    inbox: async ({ page, baseURL, isMobile, browserName }, run) => {
        const origin = new URL(baseURL);
        expect(['localhost', '127.0.0.1', '[::1]']).toContain(origin.hostname);
        const state = { ai: false, left: false, cleared: false, actions: [], unexpected: [] };
        const apiOrigins = [];
        const diagnostics = await collectBrowserDiagnostics(page, {
            origin: origin.origin, apiOrigins, captureIssues: browserName === 'chromium',
            // 공통 진단기는 숫자 ID를 지워요. 실제 방 번호·역할은 합성 응답과 호출 기록으로 확인해요.
            expectedHttp: (method, path, code) => code === 409 && (
                (method === 'DELETE' && canonicalApiPath(path) === '/api/chat/rooms/:id/messages')
                || (method === 'PUT' && canonicalApiPath(path) === '/api/chat/rooms/:id/leave')),
        });
        const context = page.context();
        await context.routeWebSocket(url => url.host !== origin.host, socket => socket.close());
        // API는 출처와 무관하게 합성 응답으로 끝내고 로컬 화면 자원만 통과시켜요.
        await context.route(url => url.origin !== origin.origin || url.pathname.startsWith('/api/'), async route => {
            const request = route.request();
            const url = new URL(request.url());
            const path = canonicalApiPath(url.pathname);
            if (!path.startsWith('/api/') || /^\/api\/\d+\/envelope\/?$/.test(path)) return route.abort();
            if (!apiOrigins.includes(url.origin)) apiOrigins.push(url.origin);
            const method = request.method();
            const user = { id: memberId, name: '확인용 회원', email: 'chat@example.invalid', role: state.ai ? 'ADMIN' : 'USER', termsAgreed: true };
            const headers = { 'access-control-allow-origin': origin.origin, 'access-control-allow-credentials': 'true' };
            if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: {
                ...headers, 'access-control-allow-methods': 'GET, POST, PUT, DELETE, OPTIONS',
                'access-control-allow-headers': request.headers()['access-control-request-headers'] ?? 'content-type',
            } });
            const ok = data => route.fulfill({ headers, json: { success: true, data } });
            if (request.resourceType() === 'eventsource') return route.fulfill({ headers, contentType: 'text/event-stream', body: 'retry: 60000\n\n' });
            if (path === '/api/service-admission') return ok({ mode: 'OFF', state: 'BYPASS' });
            if (path === '/api/auth/session') return ok({ member: user, refreshPossible: false });
            if (path === '/api/member/me') return ok(user);
            if (path === '/api/ai/status') return ok({ available: true, pilot: true });
            if (path === '/api/chat/images/config') return ok({ enabled: true, documentsEnabled: true });
            if (path === '/api/chat/unread') return ok(url.searchParams.has('split') ? { messages: 0, notifications: 0 } : 0);
            if (path === '/api/chat/conversations') return ok(pageOf(state.left || state.ai ? [] : [{
                ...room, lastMessagePreview: state.cleared ? '메시지를 나에게만 삭제했어요.' : previous,
            }]));
            if (path === '/api/chat/support/open' && method === 'POST') return ok({
                ...room, title: 'RESERVE 고객지원', canSend: true, messages: state.cleared ? [] : [
                    { id: 21, senderRole: 'MEMBER', content: previous, createdAt: '2026-10-01T12:00:00' },
                ],
            });
            if (path === roomPath + '/messages' && method === 'GET') return ok([]);
            if (path === roomPath + '/retractions') return ok({ messages: [], hiddenMessageIds: [], nextRevision: 0, nextHiddenId: 0 });
            if (path === roomPath + '/read' && method === 'POST') return ok({ read: true });
            const leave = method === 'PUT' && path === roomPath + '/leave';
            if (leave || (method === 'DELETE' && path === roomPath + '/messages')) {
                state.actions.push([method, path, url.searchParams.get('viewerRole')]);
                if (state.actions.length === 1) return route.fulfill({ status: 409, headers, json: { success: false, message: '다시 시도해주세요.' } });
                state.left = leave;
                state.cleared = true;
                return ok(null);
            }
            if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) {
                state.unexpected.push([method, path]);
                return route.abort();
            }
            if (path === '/api/notices/highlights') return ok([]);
            return ok(pageOf([]));
        });
        const press = target => isMobile ? target.tap({ timeout: 10000 }) : target.click({ timeout: 10000 });
        const open = async () => {
            await page.goto(isMobile ? '/messages' : '/?region=all');
            if (!isMobile) await button(page, '메시지 열기').click();
            await press(button(page.getByRole('navigation', { name: '메신저 화면' }), '대화'));
            await expect(page.getByRole('complementary', { name: '대화 목록' })).toBeVisible();
        };
        await run({ state, open, press });
        await diagnostics.stop();
        expect(state.unexpected).toEqual([]);
        expect(diagnostics.read().filter(item => ['javascript-exception', 'http-server-error', 'http-client-error'].includes(item.kind))).toEqual([]);
    },
});

test.use({ serviceWorkers: 'block', screenshot: 'off', trace: 'off', video: 'off' });

async function swipe(page, row, browserName, isMobile, right, full) {
    await row.scrollIntoViewIfNeeded();
    const box = await row.boundingBox();
    const start = box.x + box.width * (right ? 0.16 : 0.84);
    const y = box.y + box.height / 2;
    const steps = 10;
    const x = step => start + (right ? 1 : -1) * (full ? box.width * 0.68 : 66) * (1 - (1 - step / steps) ** 3);
    if (!isMobile) {
        await page.mouse.move(start, y);
        await page.mouse.down();
        await page.mouse.move(x(steps), y, { steps });
        await page.mouse.up();
    } else if (browserName === 'chromium') {
        const cdp = await page.context().newCDPSession(page);
        const touch = (type, step) => cdp.send('Input.dispatchTouchEvent',
            { type, touchPoints: step == null ? [] : [{ x: x(step), y }] });
        try {
            await touch('touchStart', 0);
            for (let i = 1; i <= steps; i++) await touch('touchMove', i);
            await touch('touchEnd');
        } finally {
            await cdp.detach();
        }
    } else {
        // WebKit에서는 CDP 터치 입력을 지원하지 않아 행의 포인터 처리만 검증해요.
        const pointer = (type, step) => row.dispatchEvent(type, { pointerType: 'touch', pointerId: 7, isPrimary: true,
            clientX: x(step), clientY: y, button: 0, buttons: type === 'pointerup' ? 0 : 1 });
        await pointer('pointerdown', 0);
        for (let i = 1; i <= steps; i++) await pointer('pointermove', i);
        await pointer('pointerup', steps);
    }
}

async function openManagement(page, press, ai) {
    await press(button(page, ai ? 'AI 대화 관리' : '대화 관리'));
    const menu = page.getByRole('menu').filter({ hasText: '대화 내용 삭제' });
    const first = menu.getByRole('menuitem').first();
    await expect(first).toBeVisible();
    await expect.poll(() => menu.evaluate(node => node.closest('.ant-dropdown').getAnimations({ subtree: true })
        .every(animation => ['finished', 'idle'].includes(animation.playState)))).toBe(true);
    await expect(first).not.toBeFocused();
    await expect(first).not.toHaveClass(/ant-dropdown-menu-item-active/);
    await expect(first).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    return menu;
}

const support = page => page.getByRole('complementary', { name: '대화 목록' })
    .locator('.reserve-messenger-row').filter({ hasText: 'RESERVE 고객지원' });

test('첨부 문서의 긴 이름은 두 아이콘과 정렬하고 크기는 바로 아래에 표시해요', async ({ page, inbox }) => {
    const { open, press } = inbox;
    await open();
    await press(support(page));
    const composer = page.locator('.reserve-chat-composer--compact');
    const composerHeight = () => composer.evaluate(element => element.offsetHeight);
    await expect(composer).toBeVisible();
    const initialHeight = await composerHeight();
    const name = '긴 이름이 있는 예약 안내 문서와 가게 이용 시 유의 사항.pdf';
    await page.locator('input[type=file][accept*=".pdf"]').setInputFiles({
        name, mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%%EOF'),
    });
    const card = page.locator('.reserve-chat-draft-file');
    await expect(card.getByTitle(name)).toBeVisible();
    await expect(card.locator('small')).toBeVisible();
    const positions = await card.evaluate(element => {
        const title = element.querySelector('[title]');
        const center = target => {
            const rect = target.getBoundingClientRect();
            return rect.top + rect.height / 2;
        };
        return {
            offsets: [...element.querySelectorAll('svg')].map(icon => Math.abs(center(title) - center(icon))),
            gap: element.querySelector('small').getBoundingClientRect().top - title.getBoundingClientRect().bottom,
            truncated: title.scrollWidth > title.clientWidth && getComputedStyle(title).textOverflow === 'ellipsis',
            contained: element.scrollWidth <= element.clientWidth + 1,
        };
    });
    expect(positions.offsets).toHaveLength(2);
    expect(Math.max(...positions.offsets)).toBeLessThanOrEqual(2);
    expect(Math.abs(positions.gap)).toBeLessThanOrEqual(1);
    expect(positions.truncated && positions.contained).toBe(true);
    await expect.poll(composerHeight).toBeGreaterThan(initialHeight);
    await press(card.getByRole('button', { name: '첨부 파일 제거: ' + name }));
    await expect(card).toHaveCount(0);
    await expect.poll(composerHeight).toBe(initialHeight);
});

test('support history is cleared only after a confirmed retry and the room remains', async ({ page, inbox }) => {
    const { state, open, press } = inbox;
    await open();
    const row = support(page);
    await press(row);
    const message = page.locator('.reserve-chat-message-row').filter({ hasText: previous });
    await expect(message).toBeVisible();
    const dialog = page.getByRole('dialog', { name: '대화 내용을 삭제할까요?' });
    const remove = async () => {
        const menu = await openManagement(page, press, false);
        await press(menu.getByRole('menuitem', { name: '대화 내용 삭제' }));
        await expect(dialog).toContainText('상대방의 대화는 그대로 남아요.');
    };
    await remove();
    await press(button(dialog, '취소'));
    await expect(dialog).toBeHidden();
    await expect(message).toBeVisible();
    expect(state.actions).toEqual([]);
    await remove();
    await press(button(dialog, '삭제'));
    await expect(page.getByText(failure(false))).toBeVisible();
    await expect(dialog).toBeVisible();
    await expect(message).toBeVisible();
    await press(button(dialog, '삭제'));
    await expect(dialog).toBeHidden();
    await expect(message).toHaveCount(0);
    await expect(button(page, '대화 관리')).toBeEnabled();
    await press(button(page, '대화 목록으로 돌아가기'));
    await expect(row).toContainText('메시지를 나에게만 삭제했어요.');
    await press(row);
    await expect(button(page, '대화 관리')).toBeEnabled();
    await expect(message).toHaveCount(0);
    const call = ['DELETE', roomPath + '/messages', 'MEMBER'];
    expect(state.actions).toEqual([call, call]);
});

// 앱이 연 격리 저장소에만 합성 기록을 넣어 실제 AI 질문 전송 없이 목록과 재진입을 검사해요.
async function seedAi(page) {
    await page.getByRole('radio', { name: 'AI', exact: true }).click();
    await expect(page.getByText('이 기기에 저장된 AI 대화가 없어요.')).toBeVisible();
    await page.evaluate(async ({ memberId, question }) => {
        const databases = await indexedDB.databases();
        const name = databases.some(item => item.name === 'reserve-ai-conversations') ? 'reserve-ai-conversations' : 'reserve-local-drafts';
        const db = await new Promise((resolve, reject) => {
            const request = indexedDB.open(name);
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
        const time = Date.now();
        const transaction = db.transaction('ai-turns', 'readwrite');
        for (const [index, text] of [question, '다른 방의 질문'].entries()) {
            const key = [memberId, 'fixture-' + index];
            const turn = { id: 'example', question: text, answer: { message: '합성 안내' }, createdAt: time - index };
            transaction.objectStore('ai-turns').add({ memberId: key, key: [key, turn.id], turn });
        }
        await new Promise((resolve, reject) => {
            transaction.oncomplete = resolve;
            transaction.onabort = () => reject(transaction.error);
        });
        db.close();
    }, { memberId, question });
}

for (const kind of ['support-leave', 'ai-clear', 'ai-leave']) {
    test(kind + ' swipe confirms, cancels and recovers from a failed change', async ({ page, inbox, isMobile, browserName }) => {
        const { state, open, press } = inbox;
        const ai = kind.startsWith('ai');
        const leave = kind.endsWith('leave');
        state.ai = ai;
        await open();
        if (ai) {
            await seedAi(page);
            await open();
        }
        const row = ai ? page.locator('[data-ai-thread="fixture-0"]') : support(page);
        const original = ai ? question : previous;
        await expect(row).toContainText(original);
        const dialog = page.getByRole('dialog', { name: title(leave) });
        const accept = button(dialog, leave ? '나가기' : '삭제');
        const gesture = full => swipe(page, row, browserName, isMobile, leave, full);
        if (!leave) {
            await press(row);
            await expect(page.getByRole('log', { name: 'AI 도우미 대화' })).toContainText(question);
            const menu = await openManagement(page, press, true);
            await press(menu.getByRole('menuitem', { name: '대화 내용 삭제' }));
            await expect(dialog).toContainText('이 브라우저에서');
            await press(button(dialog, '취소'));
            await expect(dialog).toBeHidden();
            await press(button(page, '대화 목록으로 돌아가기'));
            await expect(row).toContainText(original);
        }
        await gesture(false);
        await expect(dialog).toHaveCount(0);
        const action = page.getByRole('button', { name: leave ? / 채팅방 나가기$/ : / 내용 삭제$/ });
        await press(action);
        await expect(dialog).toContainText(ai ? '이 브라우저에서' : '내 계정에서');
        await press(button(dialog, '취소'));
        await expect(dialog).toBeHidden();
        await expect(row).toContainText(original);
        expect(state.actions).toEqual([]);
        if (ai) {
            // 문답 삭제가 등록된 뒤 문맥 저장소가 실패해도 이전 문답이 함께 복원돼야 해요.
            await page.evaluate(abortLater => {
                const remove = IDBObjectStore.prototype.delete;
                IDBObjectStore.prototype.delete = function (key) {
                    if (this.name !== 'ai-context') return remove.call(this, key);
                    IDBObjectStore.prototype.delete = remove;
                    if (!abortLater) throw new DOMException('합성 저장소 오류', 'DataError');
                    queueMicrotask(() => this.transaction.abort());
                    return remove.call(this, key);
                };
            }, leave);
        }
        await gesture(true);
        await press(accept);
        await expect(page.getByText(failure(leave))).toBeVisible();
        await expect(dialog).toBeHidden();
        await expect(row).toContainText(original);
        if (ai) {
            await open();
            await expect(row).toContainText(original);
        }
        await gesture(true);
        await press(accept);
        await expect(dialog).toBeHidden();
        if (leave) await expect(row).toHaveCount(0);
        else await expect(row).toContainText(empty);
        await open();
        if (ai) await expect(page.locator('[data-ai-thread="fixture-1"]')).toContainText('다른 방의 질문');
        else await expect(page.getByText('아직 문의한 내역이 없어요.')).toBeVisible();
        if (leave) await expect(row).toHaveCount(0);
        else await expect(row).toContainText(empty);
        const call = ['PUT', roomPath + '/leave', 'MEMBER'];
        expect(state.actions).toEqual(ai ? [] : [call, call]);
    });
}
