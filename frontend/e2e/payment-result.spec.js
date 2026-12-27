import { expect, test } from '@playwright/test';

async function mockResult(page, type, status, error = false) {
    const paymentRequests = [];
    await page.route('**/api/**', async route => {
        const request = route.request();
        const url = new URL(request.url());
        if (!url.pathname.startsWith('/api/')) return route.continue();
        let data = [];
        if (url.pathname.startsWith('/api/payment/')) paymentRequests.push({ path: url.pathname, method: request.method() });
        if (url.pathname === '/api/auth/session') { return route.fulfill({ json: { success: true, data: { member: { id: 1, name: '검토 사업자', email: 'owner@example.test', role: 'BUSINESS', termsAgreed: true }, refreshPossible: false } } }); }
        if (url.pathname === '/api/member/me') data = {
            id: 1, name: '검토 사업자', email: 'owner@example.test', role: 'BUSINESS', termsAgreed: true,
        };
        if (url.pathname === '/api/payment/status') {
            if (error) return route.fulfill({ status: 503, json: { success: false, message: '검토용 조회 실패' } });
            data = { type, status, merchantUid: 'RESULT-TEST', amount: 1000 };
        }
        if (url.pathname.endsWith('/unread')) data = 0;
        return route.fulfill({ json: { success: true, data } });
    });
    return paymentRequests;
}

test('forged success cannot confirm a READY payment or issue a new payment request', async ({ page }) => {
    const requests = await mockResult(page, 'reservation', 'READY');
    await page.goto('/payment/result?success=true&merchant_uid=RESULT-TEST&imp_uid=legacy-id');
    const heading = page.getByRole('heading', { name: '결제 확인 중' });
    await expect(heading).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    const headingLines = await heading.locator('.reserve-payment-result__title-text').evaluate(element => {
        const range = document.createRange();
        range.selectNodeContents(element);
        return range.getClientRects().length;
    });
    expect(headingLines).toBe(1);
    await expect(page.getByText('결제 완료', { exact: true })).not.toBeVisible();
    await expect(page.getByRole('button', { name: '내 예약', exact: true })).toBeVisible();
    await page.getByRole('button', { name: '다시 확인' }).click();
    await expect.poll(() => requests.length).toBe(2);
    expect(requests.every(request => request.method === 'GET' && request.path === '/api/payment/status')).toBe(true);
    await page.getByRole('button', { name: '내 예약', exact: true }).click();
    await expect(page).toHaveURL(url => url.pathname === '/my-reservations');
    await expect.poll(() => Object.fromEntries(new URL(page.url()).searchParams))
        .toEqual({ view: 'list', tab: 'reservation', status: 'all', sort: 'recent', page: '1' });
    expect(requests.every(request => request.method === 'GET' && request.path === '/api/payment/status')).toBe(true);
});

test('server PAID overrides a stale failure URL', async ({ page }) => {
    await mockResult(page, 'reservation', 'PAID');
    await page.goto('/payment/result?success=false&merchant_uid=RESULT-TEST&error_msg=old-error');
    await expect(page.getByText('결제 완료', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: '주문번호 복사' })).toBeVisible();
    await expect(page.getByText('old-error')).not.toBeVisible();
});

test('unknown ad result leads directly to the ad tab, including after reload', async ({ page, isMobile }) => {
    const expectAdSelection = async () => {
        await expect(page.getByRole('heading', { level: 1, name: '광고 관리' })).toBeVisible();
        if (isMobile) await page.getByRole('button', { name: '사업자 파트너 패널 메뉴 열기' }).click();
        await expect(page.getByRole('navigation', { name: '사업자 파트너 패널 메뉴', exact: true })
            .getByRole('link', { name: '광고 관리', exact: true })).toHaveAttribute('aria-current', 'page');
        if (isMobile) await page.getByRole('button', { name: '메뉴 닫기', exact: true }).click();
    };
    await mockResult(page, 'ad', 'PENDING_PAYMENT');
    await page.goto('/payment/result?success=true&type=ad&merchant_uid=RESULT-TEST');
    await expect(page.getByText('결제 확인 중', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: '광고 관리', exact: true }).click();
    await expect(page).toHaveURL(url => url.pathname === '/business');
    await expect.poll(() => Object.fromEntries(new URL(page.url()).searchParams))
        .toEqual({ tab: 'ads', advertisementStore: 'all', advertisementPage: '0' });
    await expectAdSelection();
    await page.reload();
    await expectAdSelection();
});

test('a status lookup failure never appears as payment success', async ({ page }) => {
    await mockResult(page, 'reservation', 'PAID', true);
    await page.goto('/payment/result?success=true&merchant_uid=RESULT-TEST');
    await expect(page.getByText('결제 내역 조회 실패', { exact: true })).toBeVisible();
    await expect(page.getByText(/서버에서 결제 내역을 확인하지 못했어요/)).toBeVisible();
    await expect(page.getByText('결제 완료', { exact: true })).not.toBeVisible();
});

test('a success flag without an order ID cannot display success', async ({ page }) => {
    const requests = await mockResult(page, 'reservation', 'PAID');
    await page.goto('/payment/result?success=true');
    await expect(page.getByText('결제 정보 확인 필요', { exact: true })).toBeVisible();
    expect(requests).toHaveLength(0);
});
