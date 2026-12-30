import { expect, test } from '@playwright/test';

const business = { id: 9001, name: '검토 사업자', email: 'owner@example.test', role: 'BUSINESS', termsAgreed: true };
const stores = [
    { id: 9002, name: '첫 가게', publicId: '00000000-0000-4000-8000-000000009002' },
    { id: 9003, name: '둘째 가게', publicId: '00000000-0000-4000-8000-000000009003' },
];

async function mockReservations(page, count) {
    const requests = [];
    const rows = Array.from({ length: count }, (_, index) => ({
        id: count - index, storeId: index === count - 1 ? 9003 : 9002,
        storeName: index === count - 1 ? '둘째 가게' : '첫 가게',
        storePublicId: stores[index === count - 1 ? 1 : 0].publicId, verifiedBusiness: index === count - 1,
        memberName: index === count - 1 ? '백번째밖예약자' : `검토 ${index + 1}`,
        reservationCode: `REVIEW-${count - index}`, guestCount: 1,
        reservationDate: '2030-01-01', reservationTime: '12:00:00', status: 'CONFIRMED', depositPaid: false,
    }));
    await page.route('**/api/**', async route => {
        const url = new URL(route.request().url());
        if (!url.pathname.startsWith('/api/')) return route.continue();
        let data = [];
        if (url.pathname === '/api/auth/session') { return route.fulfill({ json: { success: true, data: { member: business, refreshPossible: false } } }); }
        if (url.pathname === '/api/member/me') data = business;
        else if (url.pathname === '/api/stores/my') data = stores;
        else if (url.pathname === '/api/reservations/store') {
            requests.push(Object.fromEntries(url.searchParams));
            const search = url.searchParams.get('search') || '';
            const storeId = url.searchParams.get('storeId');
            const matching = rows.filter(row => row.memberName.includes(search) && (!storeId || row.storeId === Number(storeId)));
            const number = Number(url.searchParams.get('page') || 0);
            const size = Math.min(100, Number(url.searchParams.get('size') || 100));
            data = { content: matching.slice(number * size, (number + 1) * size),
                page: { number, size, totalElements: matching.length, totalPages: Math.ceil(matching.length / size) } };
        } else if (url.pathname.endsWith('/unread')) data = 0;
        await route.fulfill({ json: { success: true, data } });
    });
    return requests;
}

test('사업자 예약 가게명은 인증 표시와 관계없이 목록에서 밑줄 없이 연해진다', async ({ page, isMobile }) => {
    const requests = await mockReservations(page, 2);
    await page.goto('/business?tab=reservations&view=list');
    const links = page.locator('.reserve-reservation-row .reserve-booking-store-link');
    await expect(links).toHaveCount(2);
    const count = requests.length;
    for (const [index, store] of stores.entries()) {
        const link = links.nth(index);
        await expect(link).toHaveAccessibleName(store.name + ' 가게 보기');
        await expect(link).toHaveAttribute('href', '/store/' + store.publicId);
        const titleColor = await link.evaluate(node => getComputedStyle(node.parentElement).color);
        await expect(link).toHaveCSS('color', titleColor);
        if (!isMobile) {
            const secondary = await page.locator('.reserve-reservation-row-meta').nth(index).evaluate(node => getComputedStyle(node).color);
            await link.hover();
            await expect(link).toHaveCSS('text-decoration-line', 'none');
            await expect(link).toHaveCSS('color', secondary);
        }
    }
    expect(requests).toHaveLength(count);
});

for (const count of [101, 201]) {
    test(`business reservations: all ${count} rows are counted and an older row is searchable`, async ({ page, isMobile }) => {
        const requests = await mockReservations(page, count);
        await page.goto('/business');
        const reservationRows = page.locator('.reserve-reservation-row[data-list-item-id^="reservation:"]');
        const totalCount = page.getByText(`${count}건`, { exact: true });
        await expect(totalCount).toHaveText(`${count}건`);
        if (isMobile) await expect(totalCount).toBeHidden();
        else await expect(totalCount).toBeVisible();
        await expect(reservationRows).toHaveCount(15);
        await page.getByRole('navigation', { name: '예약 목록 페이지' }).getByText('2', { exact: true }).click();
        await expect.poll(() => requests.at(-1)?.page).toBe('1');
        await expect(reservationRows).toHaveCount(15);
        const search = page.getByPlaceholder('가게명, 예약자로 검색');
        await search.fill('백번째밖예약자');
        await search.press('Enter');
        const filteredCount = page.getByText('1건', { exact: true });
        await expect(filteredCount).toHaveText('1건');
        if (isMobile) await expect(filteredCount).toBeHidden();
        else await expect(filteredCount).toBeVisible();
        // 모바일에서도 보이는 식별자로 같은 행을 찾는다.
        await expect(reservationRows.getByText('REVIEW-1', { exact: true })).toBeVisible();
        expect(requests.at(-1)).toMatchObject({ page: '0', size: '15', search: '백번째밖예약자' });
    });
}

test('business reservations: a failed request is not displayed as an empty list', async ({ page }) => {
    await mockReservations(page, 101);
    await page.route('**/api/reservations/store?**', route => route.fulfill({ status: 500,
        json: { success: false, message: '검토용 조회 실패' } }));
    await page.goto('/business');
    await expect(page.getByText('서버에서 예약 목록을 처리하지 못했어요. 잠시 후 다시 시도해주세요.')).toBeVisible();
    await expect(page.getByText('예약 내역이 없어요.', { exact: true })).not.toBeVisible();
});
