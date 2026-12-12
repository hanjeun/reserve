import { test, expect } from './fixtures/releaseTest.js';
import { canonicalApiPath } from '../src/api/apiVersion.js';

const member = { id: 61, name: '예시 사업자', email: 'owner@example.invalid', role: 'BUSINESS', termsAgreed: true };
const store = { id: 31, ownerId: 61, name: '예시 공방', status: 'ACTIVE', personalRegistration: false };
const reply = { question: '주차는 어디에 하나요?', answer: '건물 뒤편에 주차할 수 있어요.' };
const pageOf = content => ({ content, page: { size: 20, number: 0, totalElements: content.length, totalPages: content.length ? 1 : 0 } });

async function mockStore(page) {
    const saved = [];
    const previews = [];
    const states = [];
    const otherWrites = [];
    let knowledge = { revision: 'a'.repeat(64), items: [], autoReplyEnabled: false };
    const rows = [
        { roomId: 71, storeId: 31, type: 'STORE', viewerRole: 'OWNER', counterpartName: '첫째 손님', unread: 1, replyState: 'AI_ANSWERED' },
        { roomId: 72, storeId: 31, type: 'STORE', viewerRole: 'OWNER', counterpartName: '둘째 손님', unread: 1, replyState: 'NEEDS_REPLY' },
    ];
    await page.route('**/api/**', async route => {
        const request = route.request();
        if (request.resourceType() === 'eventsource') return route.fulfill({ status: 204 });
        const { pathname, searchParams } = new URL(request.url());
        const path = canonicalApiPath(pathname);
        if (!path.startsWith('/api/')) return route.continue();
        const ok = data => route.fulfill({ json: { success: true, data } });
        if (path === '/api/auth/session') return ok({ member, refreshPossible: false });
        if (path === '/api/member/me') return ok(member);
        if (path === '/api/member/plan') return ok({ business: true, pro: true, storeLimit: 20 });
        if (path === '/api/stores/my') return ok([store]);
        if (path === '/api/chat/intro/stores/31/ai-knowledge') {
            if (request.method() === 'PUT') {
                saved.push(request.postDataJSON());
                knowledge = { ...knowledge, revision: 'b'.repeat(64), items: saved[0].items };
            }
            return ok(knowledge);
        }
        if (path === '/api/chat/intro/stores/31/ai-preview' && request.method() === 'POST') {
            previews.push(request.postDataJSON());
            return ok(knowledge.items.find(item => item.question === previews.at(-1).question) ?? null);
        }
        if (path === '/api/chat/store-inbox') {
            const state = searchParams.get('replyState');
            if (state) states.push(state);
            return ok(pageOf(rows.filter(row => !state || row.replyState === state)));
        }
        if (path.startsWith('/api/chat/') && request.method() !== 'GET') otherWrites.push(path);
        if (path.endsWith('/unread')) return ok(searchParams.has('split') ? { messages: 0, notifications: 0 } : 0);
        if (path === '/api/notices/highlights') return ok([]);
        return ok(pageOf([]));
    });
    return { saved, previews, states, otherWrites };
}

test('가게 답변 자료 저장과 대화 미리보기는 고객에게 메시지를 보내지 않아요', async ({ page }) => {
    const { saved, previews, otherWrites } = await mockStore(page);
    await page.goto('/business?tab=ai-support');
    const editor = page.getByRole('form', { name: '답변 자료' });
    await expect(editor.getByRole('switch', { name: '고객 자동 답변' })).not.toBeChecked();
    await editor.getByRole('button', { name: '질문 추가' }).click();
    await editor.getByRole('textbox', { name: '질문 1' }).fill(reply.question);
    await editor.getByRole('textbox', { name: '답변 1' }).fill(reply.answer);
    await editor.getByRole('button', { name: '저장하기' }).click();
    await expect(page.getByText('답변 자료를 저장했어요.')).toBeVisible();
    expect(saved).toEqual([{ revision: 'a'.repeat(64), items: [reply] }]);
    if (page.viewportSize().width < 960) await page.getByRole('radio', { name: 'AI 대화' }).click();
    const preview = page.getByRole('region', { name: 'AI 대화 미리보기' });
    await expect(preview.getByRole('link', { name: '가게 FAQ 관리' })).toHaveAttribute('href', '/business?tab=chat-intro&chatIntroStore=31');
    await preview.getByRole('textbox', { name: '미리 볼 질문' }).fill(reply.question);
    expect(previews).toHaveLength(0);
    await preview.getByRole('button', { name: '답변 미리보기', exact: true }).click();
    await expect(preview.getByRole('log').getByText(reply.answer)).toBeVisible();
    expect(previews).toEqual([{ question: reply.question }]);
    expect(otherWrites).toEqual([]);
});

test('사업자 받은 문의에서 답변 상태를 바꾸면 해당 손님 문의만 보여요', async ({ page, isMobile }) => {
    const { states } = await mockStore(page);
    if (isMobile) await page.goto('/messages');
    else {
        await page.goto('/');
        await page.getByRole('button', { name: '메시지 열기' }).click();
    }
    await page.getByRole('navigation', { name: '메신저 화면' }).getByRole('button', { name: '대화', exact: true }).click();
    const filters = page.getByRole('radiogroup', { name: '대화 목록 필터' });
    const answered = page.getByLabel('AI가 답변한 새 문의 1개');
    const pending = page.getByLabel('답변이 필요한 새 문의 1개');
    await expect(answered).toBeVisible();
    await expect(pending).toBeVisible();
    await filters.getByRole('radio', { name: 'AI가 답변한 문의' }).click();
    await expect(answered).toBeVisible();
    await expect(pending).toHaveCount(0);
    await filters.getByRole('radio', { name: '답변이 필요한 문의' }).click();
    await expect(pending).toBeVisible();
    await expect(answered).toHaveCount(0);
    expect(states).toEqual(['AI_ANSWERED', 'NEEDS_REPLY']);
});
