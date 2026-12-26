import { Buffer } from 'node:buffer';
import { canonicalApiPath } from '../../src/api/apiVersion.js';

const member = { id: 1, name: '브라우저 점검 회원', email: 'browser-check@example.invalid', role: 'ADMIN', termsAgreed: true };
const room = { roomId: 7, type: 'STORE', storeId: 7, storeName: '브라우저 점검 가게', counterpartName: '브라우저 점검 가게',
    title: '브라우저 점검 가게', viewerRole: 'MEMBER', unread: 0, canSend: true };
const empty = { content: [], page: { number: 0, size: 20, totalElements: 0, totalPages: 0 } };
const intro = { configured: false, items: [], greeting: '' };
const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aJ1sAAAAASUVORK5CYII=', 'base64');
const sourceTitle = '사업자 계정과 가게 등록';
const knownQuestion = '실내 모임 장소를 예약받으려면 어떤 계정이 필요해요?';
const unknownQuestion = '반려 서류를 다시 내면 심사 수수료는 얼마예요?';
const knownAnswer = '가게 등록은 사업자 권한으로 이용해요.';
const unknownAnswer = '공개 안내에서 재심사 수수료를 확인할 수 없어요.';

const replies = new Map([
    ['GET /api/auth/session', { member, refreshPossible: false }],
    ['GET /api/service-admission', { mode: 'OFF', state: 'BYPASS' }],
    ['GET /api/member/me', member],
    ['GET /api/member/plan', null],
    ['GET /api/member/login-methods', {}],
    ['GET /api/member/mfa', { factors: [] }],
    ['GET /api/feed/me/profile', { nickname: '브라우저 점검 회원', visibility: 'PUBLIC' }],
    ['GET /api/ai/status', { available: true, providerName: 'OpenAI', pilot: false }],
    ['GET /api/stores', empty],
    ['GET /api/stores/regions', []],
    ['GET /api/notices/highlights', []],
    ['GET /api/chat/unread', { messages: 0, notifications: 0 }],
    ['GET /api/chat/conversations', { ...empty, content: [room] }],
    ['GET /api/chat/store-inbox', empty],
    ['GET /api/admin/chat/rooms', empty],
    ['GET /api/chat/intro/support', intro],
    ['GET /api/chat/intro/stores/7', intro],
    ['GET /api/chat/images/config', { enabled: true }],
    ['GET /api/chat/rooms/7/messages', []],
    ['GET /api/chat/rooms/7/retractions', { messages: [], hiddenMessageIds: [] }],
    ['POST /api/chat/rooms/7/read', null],
    ['POST /api/chat/stores/7/open', { ...room, messages: [
        { id: 1, senderRole: 'OWNER', content: '브라우저 점검 메시지' },
        { id: 2, senderRole: 'OWNER', content: '', imageUrl: '/api/chat/images/2', imageWidth: 1, imageHeight: 1 },
    ] }],
]);

export async function interceptSignedInBrowserApis(context, localOrigins, origin) {
    // 모든 API를 가로채고 새 요청을 실패로 표시해 개인 계정이나 실제 채팅에 접근하지 않는다.
    await context.route(url => localOrigins.has(url.origin) && /^\/api\//.test(url.pathname), route => {
        const request = route.request();
        const path = canonicalApiPath(new URL(request.url()).pathname);
        const method = request.method();
        const headers = { 'access-control-allow-origin': origin, 'access-control-allow-credentials': 'true' };
        if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: {
            ...headers, 'access-control-allow-methods': 'GET, HEAD, POST, OPTIONS',
            'access-control-allow-headers': request.headers()['access-control-request-headers'] || 'content-type',
        } });
        if ((method === 'HEAD' || method === 'GET') && path === '/api/chat/images/2') {
            return route.fulfill({ headers, contentType: 'image/png', ...(method === 'GET' ? { body: image } : {}) });
        }
        if (method === 'GET' && path === '/api/updates/events') {
            const ready = JSON.stringify({ epoch: 'local-browser-check', revision: 0, domains: [] });
            return route.fulfill({ headers, contentType: 'text/event-stream', body: `event: ready\ndata: ${ready}\n\n` });
        }
        if (method === 'POST' && path === '/api/ai/turns/stream') {
            const question = request.postDataJSON()?.question;
            if (![knownQuestion, unknownQuestion].includes(question)) return route.fulfill({ headers, status: 501 });
            const known = question === knownQuestion;
            const result = { message: known ? knownAnswer : unknownAnswer, stores: [], posts: [], reservations: [],
                sources: known ? [{ title: sourceTitle, path: '/guide/business#register' }] : [] };
            return route.fulfill({ headers, contentType: 'application/x-ndjson', body: JSON.stringify({ type: 'done', result }) + '\n' });
        }
        const key = `${method} ${path}`;
        if (!replies.has(key)) return route.fulfill({ headers, status: 501 });
        return route.fulfill({ headers, json: { success: true, data: replies.get(key) } });
    });
}

export function signedInBrowserPlans(mobile) {
    const surface = page => page.locator(mobile ? '.reserve-messages-page' : '.reserve-chat-panel');
    const openMessenger = async page => {
        if (mobile) {
            await page.getByRole('link', { name: 'RESERVE 홈', exact: true }).click();
            await page.getByRole('link', { name: '메시지', exact: true }).click();
            await page.waitForURL(url => url.pathname === '/messages');
        } else {
            await page.getByRole('button', { name: '메시지 열기', exact: true }).click();
        }
    };

    return [
        ['/my-page', page => page.getByRole('region', { name: '내 정보 수정', exact: true }), async page => {
            const editor = page.getByRole('region', { name: '내 정보 수정', exact: true });
            await editor.getByRole('tab', { name: '프로필', exact: true }).click();
            await page.waitForURL(url => url.searchParams.get('tab') === 'profile');
            await editor.getByRole('tabpanel').getByText('프로필 공개 범위', { exact: true }).waitFor({ state: 'visible' });
            await editor.getByRole('tab', { name: /이름$/ }).click();
            await editor.getByRole('tabpanel').getByRole('textbox').first().waitFor({ state: 'visible' });
        }],
        ['/messages', surface, async page => {
            const view = surface(page);
            await view.getByRole('button', { name: '대화', exact: true }).click();
            await view.getByRole('complementary', { name: '대화 목록' })
                .getByRole('button', { name: /^브라우저 점검 가게(?! 대화 메뉴)(?:\s|$)/ }).click();
            await view.getByText('브라우저 점검 메시지', { exact: true }).waitFor({ state: 'visible' });
            await view.getByRole('button', { name: '사진 크게 보기' }).click();
            await page.locator('.reserve-image-preview').waitFor({ state: 'visible' });
            await page.keyboard.press('Escape');
            await page.locator('.reserve-image-preview').waitFor({ state: 'hidden' });
            await view.getByRole('textbox', { name: '메시지 입력' }).waitFor({ state: 'visible' });
        }, openMessenger],
        ['/messages (AI)', page => surface(page).getByRole('textbox', { name: 'AI 도우미에게 질문' }), async page => {
            const log = surface(page).getByRole('log', { name: 'AI 도우미 대화' });
            const input = surface(page).getByRole('textbox', { name: 'AI 도우미에게 질문' });
            for (const [question, reply] of [[knownQuestion, knownAnswer], [unknownQuestion, unknownAnswer]]) {
                await input.fill(question);
                await surface(page).getByRole('button', { name: 'AI로 질문 보내기' }).click();
                await log.getByText(reply, { exact: true }).waitFor({ state: 'visible' });
            }
            const answers = log.getByRole('group', { name: 'AI 도우미 답변' });
            await answers.first().getByRole('link', { name: new RegExp(sourceTitle) }).waitFor({ state: 'visible' });
            if (await answers.last().getByRole('link').count() !== 0) throw new Error('Source shown on an unsupported answer');
        }, async page => {
            const view = surface(page);
            const back = view.getByRole('button', { name: '대화 목록으로 돌아가기' });
            if (await back.isVisible()) await back.click();
            await view.getByRole('button', { name: '홈', exact: true }).click();
            await view.getByRole('button', { name: 'AI 도우미', exact: true }).click();
        }],
    ];
}
