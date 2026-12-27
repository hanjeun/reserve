import { expect, test } from '@playwright/test';

const member = { id: 41, name: '화면 검사 사업자', email: 'ui@example.test', role: 'BUSINESS', termsAgreed: true };
const stores = [
    { id: 1, name: '첫 가게', address: '서울특별시', serviceDomain: 'FOOD', category: '카페', rating: 0, reviewCount: 0 },
    { id: 2, name: '둘째 가게', address: '경기도', serviceDomain: 'BEAUTY_CLINIC', category: '뷰티', rating: 4.5, reviewCount: 2 },
];
const reservations = [
    { id: 12, storeId: 1, storeName: '첫 가게', reservationCode: 'R-12',
        reservationDate: '2026-10-02', reservationTime: '15:00', status: 'PENDING',
        depositAmount: 0, depositPaid: false, guestCount: 1 },
    { id: 11, storeId: 2, storeName: '둘째 가게', reservationCode: 'R-11',
        reservationDate: '2026-09-30', reservationTime: '11:00', status: 'COMPLETED',
        depositAmount: 0, depositPaid: false, guestCount: 2 },
];
const emptyPage = { content: [], page: { number: 0, totalElements: 0, totalPages: 0 } };

const advanceRegistrationToIdentity = async page => {
    await expect(page.getByRole('heading', { name: '어떤 가게를 운영하시나요?', exact: true })).toBeVisible();
    await page.getByRole('group', { name: '서비스 분야', exact: true })
        .getByRole('button', { name: '맛집 · 카페', exact: true }).click();
    await page.getByRole('button', { name: '다음', exact: true }).click();
    await expect(page.getByRole('heading', { name: '손님을 어떻게 받고 싶으세요?', exact: true })).toBeVisible();
    await page.getByRole('group', { name: '손님 접수 방식', exact: true })
        .getByRole('button', { name: '예약', exact: true }).click();
    await page.getByRole('button', { name: '다음', exact: true }).click();
    await expect(page.getByRole('heading', { name: '손님이 무엇을 선택하면 되나요?', exact: true })).toBeVisible();
    await page.getByRole('group', { name: '예약 방식', exact: true })
        .getByRole('button', { name: '시간대', exact: true }).click();
    await page.getByRole('button', { name: '다음', exact: true }).click();
    await expect(page.getByRole('heading', { name: '언제 가게를 운영하시나요?', exact: true })).toBeVisible();
    await page.getByLabel('영업 시간', { exact: true }).click();
    const hours = page.getByRole('dialog', { name: '시간 범위 선택' });
    await hours.getByRole('textbox', { name: '시작 시간 직접 입력', exact: true }).fill('09:00');
    await hours.getByRole('textbox', { name: '종료 시간 직접 입력', exact: true }).fill('18:00');
    await hours.getByRole('button', { name: '선택 완료', exact: true }).click();
    await expect(page.getByLabel('영업 시간', { exact: true })).toHaveText(/09:00.*18:00/);
    await page.getByRole('button', { name: '다음', exact: true }).click();
    await expect(page.getByRole('heading', { name: '예약을 어떤 규칙으로 받을까요?', exact: true })).toBeVisible();
    await page.getByRole('button', { name: '다음', exact: true }).click();
    await expect(page.getByRole('heading', { name: '노쇼 예약금을 설정하실 건가요?', exact: true })).toBeVisible();
    await page.getByRole('radio', { name: '예약금 없이 받기', exact: true }).click();
    await page.getByRole('button', { name: '다음', exact: true }).click();
    await expect(page.getByRole('heading', { name: '손님에게 가게를 소개해주세요.', exact: true })).toBeVisible();
};

test.beforeEach(async ({ page }) => {
    await page.route('**/api/**', route => {
        const url = new URL(route.request().url());
        const path = url.pathname;
        if (!path.startsWith('/api/')) return route.continue();
        if (path === '/api/reservations/my') return route.fulfill({ status: 410, json: { success: false,
            message: '예약 조회 방식이 변경됐어요. 화면을 새로고침한 뒤 다시 시도해주세요.' } });
        if (path === '/api/reservations/my/page') {
            const params = url.searchParams;
            const keyword = (params.get('search') ?? '').toLowerCase();
            let content = reservations.filter(row => (!params.get('status') || row.status === params.get('status'))
                && (!keyword || [row.storeName, row.reservationCode, row.specialRequest].some(value => value?.toLowerCase().includes(keyword))));
            if (params.get('sort') === 'oldest') content = [...content].reverse();
            if (params.get('sort') === 'visit') content = [...content].sort((a, b) => `${a.reservationDate}T${a.reservationTime}`.localeCompare(`${b.reservationDate}T${b.reservationTime}`));
            const number = Number(params.get('page') ?? 0);
            const size = Number(params.get('size') ?? 15);
            return route.fulfill({ json: { success: true, data: { content: content.slice(number * size, (number + 1) * size),
                page: { number, size, totalElements: content.length, totalPages: Math.ceil(content.length / size) } } } });
        }
        if (path === '/api/auth/session') { return route.fulfill({ json: { success: true, data: { member: member, refreshPossible: false } } }); }
        const data = path === '/api/member/me' ? member
            : path === '/api/stores/my' ? stores : emptyPage;
        return route.fulfill({ json: { success: true, data } });
    });
});

test('owned stores hide only the region control; reservations reuse view, status and sort menus', async ({ page }) => {
    await page.goto('/my-stores');
    await expect(page.getByRole('heading', { name: '내 가게 관리' })).toBeVisible();
    await page.getByRole('button', { name: '내 가게 목록 필터', exact: true }).click();
    await expect(page.getByRole('radiogroup', { name: '서비스 분야' })).toBeVisible();
    await expect(page.getByRole('radiogroup', { name: '가게 정렬' })).toBeVisible();
    await page.getByRole('button', { name: '취소', exact: true }).click();
    await expect(page.getByRole('button', { name: /전체 지역/ })).toHaveCount(0);
    await page.goto('/stores');
    await expect(page.getByRole('button', { name: /전체 지역/ })).toBeVisible();

    await page.goto('/my-reservations');
    await expect(page.getByRole('heading', { name: '내 예약 확인' })).toBeVisible();
    const filter = page.getByRole('button', { name: '예약 목록 필터' });
    await expect(filter).toBeVisible();
    const viewToggle = page.getByRole('button', { name: '사진형 보기로 전환' });
    await expect(viewToggle).toBeVisible();
    await expect(filter).toBeEnabled();
    await expect(viewToggle).toBeEnabled();
    await expect(filter.locator('svg')).toHaveCount(1);
    await expect(filter).toHaveCSS('width', '44px');
    await expect(filter).toHaveCSS('height', '44px');
    await expect(filter).toHaveAttribute('aria-haspopup', 'dialog');

    await viewToggle.click();
    const cards = page.locator('.reserve-reservation-summary-card');
    await expect(cards).toHaveCount(2);
    await expect(page).toHaveURL(/view=cards/);
    await filter.click();
    const reservationFilter = page.getByRole('dialog', { name: '필터' });
    const status = reservationFilter.getByRole('radiogroup', { name: '예약 상태' });
    const sort = reservationFilter.getByRole('radiogroup', { name: '예약 정렬' });
    await expect(status.getByRole('radio', { name: '전체 상태' })).toBeChecked();
    await sort.getByRole('radio', { name: '오래된 예약순' }).click();
    await expect(cards.first()).toContainText('첫 가게');
    await reservationFilter.getByRole('button', { name: '적용' }).click();
    await expect(reservationFilter).toBeHidden();
    await expect(cards.first()).toContainText('둘째 가게');
    await expect(filter).toBeFocused();
    await filter.click();
    await expect(sort.getByRole('radio', { name: '오래된 예약순' })).toBeChecked();
    await status.getByRole('radio', { name: '승인 대기' }).click();
    await reservationFilter.getByRole('button', { name: '적용' }).click();
    await expect(reservationFilter).toBeHidden();
    await expect(cards).toHaveCount(1);
    await expect(cards.first()).toContainText('첫 가게');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
});

test('결제 타이머와 최대 예약금이 있어도 날짜와 실행 버튼을 한 줄에 표시해요', async ({ page, isMobile }) => {
    if (isMobile) await page.addInitScript(() => localStorage.setItem('reserve:font', 'suite'));
    const pending = { ...reservations[0], storeName: '가게 이름이 긴 테스트 매장 본점', reservationCode: 'R-20280828-WWWW', reservationDate: '2028-08-28',
        reservationTime: '08:08', depositAmount: 100000, paymentDeadline: new Date(Date.now() + 600000).toISOString() };
    await page.route('**/api/reservations/my/page**', route => route.fulfill({
        json: { success: true, data: { content: [pending], page: { number: 0, size: 15, totalElements: 1, totalPages: 1 } } },
    }));
    await page.goto('/');
    const account = page.getByRole('button', { name: '내 계정 메뉴 열기' });
    await account.click();
    await expect(account).toHaveAttribute('aria-expanded', 'true');
    const entry = page.getByRole('menuitem', { name: '내 예약 확인', exact: true });
    await expect(entry.locator('.anticon-calendar svg')).toBeVisible();
    const [response] = await Promise.all([
        page.waitForResponse(result => result.request().method() === 'GET' && new URL(result.url()).pathname === '/api/reservations/my/page'),
        entry.click(),
    ]);
    expect(response.status()).toBe(200);
    await expect(page).toHaveURL(/\/my-reservations(?:\?|$)/);
    await expect(account).toHaveAttribute('aria-expanded', 'false');
    const row = page.locator('.reserve-reservation-row');
    await expect(row.getByRole('timer')).toBeVisible();
    await expect(row.getByText('100,000원')).toBeVisible();
    const actions = row.locator('.reserve-reservation-actions > button');
    await expect(actions).toHaveText(['결제하기', '변경', '취소']);
    const image = row.locator('.reserve-reservation-row-image');
    const title = row.locator('.reserve-fitted-title');
    const reference = row.getByText(pending.reservationCode, { exact: true });
    const date = row.getByText(pending.reservationDate, { exact: true });
    const time = row.getByText(pending.reservationTime, { exact: true });
    await expect(title).toHaveText(pending.storeName);
    await expect(reference).toHaveCSS('text-overflow', 'ellipsis');
    for (const width of [320, 325, 326, 333, 334, 342, 343, 344, 359, 360, 375, 390, 423, 424, 575]) {
        await page.setViewportSize({ width, height: 720 });
        await expect(row.locator('.reserve-reservation-actions')).toHaveCSS('column-gap', '8px');
        await expect(actions.locator('.anticon:visible')).toHaveCount(0);
        await page.evaluate(async () => { await document.fonts.ready; });
        await expect(reference).toBeVisible();
        if (width === 320 || width === 575) {
            expect(await reference.evaluate(el => el.scrollWidth > el.clientWidth)).toBe(width === 320);
        }
        for (const part of [date, time]) {
            await expect(part).toBeVisible();
            expect(await part.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
        }
        const boxes = await Promise.all([image, title, reference, row.getByRole('timer'), date, time, ...await actions.all()].map(element => element.boundingBox()));
        const [photo, name, code, timer, day, clock, pay, edit, cancel] = boxes;
        expect(photo.x + photo.width).toBeLessThan(name.x);
        expect(photo.y + photo.height / 2).toBeGreaterThan(name.y + name.height);
        expect(photo.y + photo.height / 2).toBeLessThan(day.y);
        expect(name.x).toBeCloseTo(code.x, 1);
        expect(code.x).toBeCloseTo(day.x, 1);
        expect(name.y + name.height).toBeLessThanOrEqual(code.y);
        expect(code.y + code.height).toBeLessThanOrEqual(day.y);
        expect(code.x + code.width).toBeLessThan(timer.x);
        expect(pay.x - clock.x - clock.width, `${width}px에서 시간과 첫 실행 버튼 사이 간격`).toBeGreaterThanOrEqual(6);
        expect(await time.evaluate(el => {
            const rect = el.getBoundingClientRect();
            return !!document.elementFromPoint(rect.right - 1, rect.y + rect.height / 2)?.closest('.reserve-reservation-row-detail');
        })).toBe(true);
        for (const box of [clock, pay, edit, cancel]) {
            expect(Math.abs(box.y + box.height / 2 - day.y - day.height / 2)).toBeLessThan(1);
        }
        expect(edit.x - pay.x - pay.width).toBeCloseTo(8, 1);
        expect(cancel.x - edit.x - edit.width).toBeCloseTo(8, 1);
    }
    await page.setViewportSize({ width: 576, height: 720 });
    await expect(row.locator('.reserve-reservation-actions')).toHaveCSS('column-gap', '14px');
    await expect(actions.locator('.anticon').first()).toBeVisible();
    await expect(actions.nth(1)).toHaveAccessibleName('변경');
    await expect(actions.nth(2)).toHaveAccessibleName('취소');
    await page.setViewportSize({ width: 320, height: 720 });
    await actions.first().focus();
    await page.keyboard.press('Shift+Tab');
    const main = row.locator('.reserve-reservation-row-main');
    const trigger = row.locator('.reserve-reservation-row-detail');
    await expect(trigger).toBeFocused();
    await expect(trigger).toHaveCSS('outline-style', 'none');
    await expect(main).toHaveCSS('outline-style', 'solid');
    await page.keyboard.press('Tab');
    await expect(actions.first()).toBeFocused();
    await expect(main).toHaveCSS('outline-style', 'none');
    await time.click();
    const detail = page.getByRole('dialog', { name: '예약 상세' });
    await expect(detail.getByText(pending.reservationCode, { exact: true })).toBeVisible();
});

test('a selected list presentation survives a return to the same reservation page', async ({ page }) => {
    await page.goto('/my-reservations');
    await expect(page.getByRole('heading', { name: '내 예약 확인' })).toBeVisible();

    await page.getByRole('button', { name: '사진형 보기로 전환' }).click();
    await expect(page.locator('.reserve-reservation-summary-card')).toHaveCount(2);
    await expect(page).toHaveURL(/view=cards/);

    await page.goto('/stores');
    await page.goto('/my-reservations');

    await expect(page.locator('.reserve-reservation-summary-card')).toHaveCount(2);
    await expect(page).toHaveURL(/view=cards/);
});

test('confirmation buttons have their former compact height and creating a new draft deletes the old one', async ({ page }) => {
    await page.goto('/my-reservations');
    await expect(page.getByRole('button', { name: '예약 목록 필터' })).toBeVisible();
    await page.locator('.reserve-myreservation-row').first().getByRole('button', { name: '취소' }).click();
    const confirm = page.getByRole('dialog').filter({ hasText: '예약 취소' });
    await expect(confirm).toBeVisible();
    const buttons = confirm.locator('.ant-modal-confirm-btns .ant-btn');
    await expect(buttons).toHaveCount(2);
    for (const button of await buttons.all()) {
        const height = await button.evaluate(element => parseFloat(getComputedStyle(element).height));
        expect(height).toBeGreaterThanOrEqual(32);
        expect(height).toBeLessThan(40);
    }
    const sentenceGap = await confirm.locator('.ant-modal-confirm-content > div + div').evaluate(
        element => getComputedStyle(element).marginTop);
    expect(sentenceGap).toBe('0px');
    await confirm.getByRole('button', { name: '닫기' }).click();

    await page.goto('/store/register');
    await advanceRegistrationToIdentity(page);
    await expect(page.getByPlaceholder('가게 이름')).toBeVisible();
    await page.getByPlaceholder('가게 이름').fill('이전 초안 가게');
    await page.getByRole('button', { name: '임시저장' }).click();
    await expect(page.getByText(/임시저장됨/)).toBeVisible();
    await page.reload();
    const restore = page.getByRole('dialog').filter({ hasText: '임시저장된 내용이 있어요' });
    await expect(restore).toBeVisible();
    for (const button of await restore.locator('.ant-modal-confirm-btns .ant-btn').all()) {
        const height = await button.evaluate(element => parseFloat(getComputedStyle(element).height));
        expect(height).toBeGreaterThanOrEqual(32);
        expect(height).toBeLessThan(40);
    }
    await restore.getByRole('button', { name: '새로 작성' }).click();
    await expect(restore).toBeHidden();
    await page.reload();
    await advanceRegistrationToIdentity(page);
    await expect(page.getByPlaceholder('가게 이름')).toBeVisible();
    await expect(page.getByPlaceholder('가게 이름')).toHaveValue('');
    await expect(page.getByRole('dialog').filter({ hasText: '임시저장된 내용이 있어요' })).toHaveCount(0);
});
