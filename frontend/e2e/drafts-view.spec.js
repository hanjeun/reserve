import { expect, test } from './fixtures/releaseTest.js';
import { canonicalApiPath } from '../src/api/apiVersion.js';

test('draft links and reloads preserve both list and card views', { tag: '@release-smoke' }, async ({ page }) => {
    const member = { id: 41, name: '확인 사용자', email: 'drafts@example.test', role: 'USER', termsAgreed: true };
    const draft = { id: 7, content: '릴리스 확인용 초안', state: 'DRAFT', revision: 0, updatedAt: '2026-12-01T12:00:00Z' };
    await page.route('**/api/**', route => {
        const path = canonicalApiPath(new URL(route.request().url()).pathname);
        if (!path.startsWith('/api/')) return route.continue();
        let data = null;
        if (path === '/api/auth/session') data = { member, refreshPossible: false };
        if (path === '/api/member/me') data = member;
        if (path === '/api/feed/config') data = { enabled: true };
        if (path === '/api/feed/me/posts') data = { content: [draft], totalElements: 1 };
        return route.fulfill({ json: { success: true, data } });
    });

    await page.goto('/drafts');
    await expect(page).toHaveURL(/\/drafts\?view=list$/);
    const drafts = page.getByRole('list', { name: '피드 초안' });
    await expect(drafts).toHaveClass(/reserve-store-list-rows/);
    await page.getByRole('button', { name: '카드형 보기로 전환' }).click();
    await expect(page).toHaveURL(/\/drafts\?view=cards$/);
    await expect(drafts).toHaveClass(/reserve-draft-list--cards/);
    await page.getByRole('link', { name: '피드 게시글 모두 보기' }).click();
    await expect(page).toHaveURL(/\/drafts\?tab=posts&view=cards$/);
    await page.reload();
    await expect(drafts).toHaveClass(/reserve-draft-list--cards/);
    await page.getByRole('button', { name: '목록형 보기로 전환' }).click();
    await expect(page).toHaveURL(/\/drafts\?tab=posts&view=list$/);
    await expect(drafts).toHaveClass(/reserve-store-list-rows/);
    await expect(page.getByRole('button', { name: '릴리스 확인용 초안 이어서 작성' })).toBeVisible();
});
