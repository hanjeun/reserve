import { expect, test } from '@playwright/test';

const admin = {
    id: 1,
    name: '검증 관리자',
    email: 'admin@example.test',
    role: 'ADMIN',
    termsAgreed: true,
};

const pageOf = (content, totalElements) => ({
    content,
    page: { number: 0, size: 20, totalElements, totalPages: totalElements ? 1 : 0 },
});

const ok = (route, data) => route.fulfill({ json: { success: true, data } });

async function mockAdminApi(page) {
    await page.route('**/api/**', async route => {
        const url = new URL(route.request().url());
        if (!url.pathname.startsWith('/api/')) return route.continue();

        let data = pageOf([], 0);
        if (url.pathname === '/api/auth/session') { return route.fulfill({ json: { success: true, data: { member: admin, refreshPossible: false } } }); }
        if (url.pathname === '/api/member/me' || url.pathname === '/api/auth/refresh') data = admin;
        if (url.pathname === '/api/admin/chat/reports') data = pageOf([{
            id: 1, storeName: '테스트 가게', reporterRole: 'MEMBER', reason: 'OTHER',
            messageId: null, details: '확인용 신고', status: 'OPEN', createdAt: '2026-09-22T10:00:00',
        }], 25);
        if (url.pathname === '/api/admin/trash') data = pageOf([{
            id: 2, entityType: 'RESERVATION', entityId: 7, snapshot: '{}', actorEmail: 'admin@example.test',
            createdAt: '2026-09-22T10:00:00', expiresAt: '2026-10-22T10:00:00',
        }], 9);
        if (url.pathname === '/api/admin/audit-logs') data = pageOf([{
            id: 3, action: 'SOFT_DELETE', entityType: 'RESERVATION', entityId: 7,
            snapshot: '{}', actorEmail: 'admin@example.test', createdAt: '2026-09-22T10:00:00',
        }], 25);
        if (url.pathname === '/api/admin/mail/sent') data = pageOf([{
            id: 4, toEmail: 'member@example.test', subject: '테스트 메일', bodyPreview: '본문 미리보기',
            sentAt: '2026-09-22T10:00:00',
        }], 1);
        if (url.pathname === '/api/admin/mail/sent/4/thread') data = { hasMore: false, messages: [{
            id: 4, received: false, email: 'member@example.test', at: '2026-09-22T10:00:00',
            subject: '테스트 메일', text: '본문', html: '<strong>서식이 있는 본문</strong>', attachments: [],
        }] };
        if (url.pathname.endsWith('/waiting-count') || url.pathname.endsWith('/unread')) data = 0;

        return ok(route, data);
    });
}

test.beforeEach(async ({ context, page }) => {
    await context.clearCookies();
    await page.addInitScript(() => {
        // 메일과 같은 출처의 프레임에서 저장소를 지우면 상위 창에 로그아웃이 전달돼요.
        if (window.self !== window.top) return;
        window.localStorage.clear();
        window.sessionStorage.clear();
    });
    await mockAdminApi(page);
});

test('admin filtered counts stay attached and remain visible on mobile', async ({ page }) => {
    const tabs = [
        { key: 'reports', count: '25건', filter: '채팅 신고 필터', group: '채팅 신고 상태' },
        { key: 'trash', count: '9건', filter: '휴지통 필터', group: '삭제 항목 유형' },
        { key: 'audit-logs', count: '25건', filter: '시스템 로그 필터', group: '로그 유형' },
    ];

    for (const tab of tabs) {
        const management = tab.key === 'reports';
        await page.goto(`/admin?tab=${tab.key}${management ? '&queueType=CHAT' : ''}`);
        const toolbar = page.locator(management ? '.reserve-management-toolbar' : '.reserve-filter-toolbar-primary');
        const filter = toolbar.getByRole('button', { name: tab.filter });
        const glyph = filter.locator('svg');
        const count = toolbar.getByText(tab.count, { exact: true });

        await expect(toolbar).toBeVisible();
        await expect(filter).toBeVisible();
        await expect(glyph).toBeVisible();
        await expect(count).toBeVisible();

        const [filterBox, countBox, toolbarBox] = await Promise.all([
            filter.boundingBox(), count.boundingBox(), toolbar.boundingBox(),
        ]);
        expect(filterBox).toMatchObject({ width: 44, height: 44 });
        expect(await glyph.boundingBox()).toMatchObject({ width: 20, height: 20 });
        expect(countBox).not.toBeNull();
        expect(toolbarBox).not.toBeNull();
        if (management) {
            const [leadingBox, trailingBox] = await Promise.all([
                toolbar.locator('.reserve-management-toolbar-leading').boundingBox(),
                toolbar.locator('.reserve-management-toolbar-trailing').boundingBox(),
            ]);
            expect(leadingBox).not.toBeNull();
            expect(trailingBox).not.toBeNull();
            await expect(toolbar).toHaveCSS('column-gap', '12px');
            expect(trailingBox.x - (leadingBox.x + leadingBox.width)).toBeCloseTo(12, 0);
            expect(countBox.x).toBeGreaterThanOrEqual(leadingBox.x);
            expect(countBox.x + countBox.width).toBeLessThanOrEqual(leadingBox.x + leadingBox.width);
            expect(countBox.x + countBox.width).toBeLessThanOrEqual(filterBox.x);
            expect(filterBox.x).toBeGreaterThanOrEqual(trailingBox.x);
            expect(trailingBox.x + trailingBox.width).toBeCloseTo(toolbarBox.x + toolbarBox.width, 0);
            expect(leadingBox.y + leadingBox.height / 2).toBeCloseTo(trailingBox.y + trailingBox.height / 2, 0);
        } else {
            const visualGap = countBox.x - (filterBox.x + filterBox.width);
            expect(visualGap).toBeGreaterThanOrEqual(12);
            expect(visualGap).toBeLessThanOrEqual(24);
        }
        expect(toolbarBox.width).toBeLessThanOrEqual(await page.evaluate(() => document.documentElement.clientWidth));
        await filter.click();
        const dialog = page.getByRole('dialog', { name: '필터' });
        await expect(dialog.getByRole('radiogroup', { name: tab.group })).toBeVisible();
        await dialog.getByRole('button', { name: '취소' }).click();
        await expect(dialog).toBeHidden();
    }
});

test('mail composition keeps the type deliberate and draft actions in two columns', async ({ page, isMobile }) => {
    if (isMobile) await page.setViewportSize({ width: 320, height: 640 });
    await page.goto('/admin?tab=mailbox&mailFolder=sent');
    await page.getByRole('button', { name: '새 메일', exact: true }).click();
    const draft = page.getByRole('dialog', { name: '새 메일 작성' });
    await expect(draft.getByRole('radio', { checked: false })).toHaveCount(2);
    await draft.getByRole('button', { name: '미리보기' }).click();
    await expect(draft.getByText('메일 유형을 선택해주세요.')).toBeVisible();
    const ad = draft.getByRole('radio', { name: '광고성 메일' });
    await ad.click();
    await expect(ad).toBeChecked();
    const buttons = draft.locator('.reserve-modal-actions > button');
    await expect(buttons).toHaveText(['취소', '임시저장', '미리보기']);
    const [cancel, save, preview] = await buttons.evaluateAll(nodes => nodes.map(node => ({
        left: node.offsetLeft, top: node.offsetTop, right: node.offsetLeft + node.offsetWidth,
        fits: node.scrollWidth <= node.clientWidth + 1,
    })));
    expect([cancel.fits, save.fits, preview.fits]).toEqual([true, true, true]);
    expect(cancel.top).toBe(save.top);
    expect(cancel.right).toBeLessThan(save.left);
    expect(preview.top).toBeGreaterThan(save.top);
    expect(preview.left).toBe(cancel.left);
    expect(Math.abs(preview.right - save.right)).toBeLessThanOrEqual(1);
});

test('mailbox keeps the trash action in the selected message detail', async ({ page }) => {
    const listing = page.waitForRequest(request => new URL(request.url()).pathname === '/api/admin/mail/sent');
    await page.goto('/admin?tab=mailbox&mailFolder=sent');

    const query = new URL((await listing).url()).searchParams;
    expect(query.get('summary')).toBe('true');
    expect(query.get('size')).toBe('20');
    await expect(page.getByText('member@example.test')).toBeVisible();
    await expect(page.locator('.reserve-maillist-trash')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /메일을 휴지통으로/ })).toHaveCount(0);

    await page.getByRole('button', { name: /member@example\.test/ }).click();
    const detail = page.getByRole('region', { name: '메일 대화' });
    await expect(detail.frameLocator('iframe').locator('strong')).toHaveText('서식이 있는 본문');
    await expect(detail.locator('button[aria-expanded], select, [role="radiogroup"]')).toHaveCount(0);
    const info = detail.locator('.reserve-mail-info');
    await expect(info).toContainText('보낸 시간');
    const trash = detail.getByRole('button', { name: /휴지통$/ });
    await expect(trash).toBeVisible();
    const rect = await info.boundingBox();
    expect((await trash.boundingBox()).y).toBeGreaterThanOrEqual(rect.y + rect.height - 1);
});
