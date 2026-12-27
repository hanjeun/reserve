import { expect, test } from '@playwright/test';
import { installReleasePreview, store, STORE_PUBLIC_ID } from './fixtures/reservation-release-preview';
import { canonicalApiPath } from '../src/api/apiVersion';

async function openBooking(page, isMobile, bookingType) {
    await page.setViewportSize(isMobile ? { width: 360, height: 740 } : { width: 1280, height: 720 });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    const fixture = await installReleasePreview(page);
    await page.route(url => canonicalApiPath(url.pathname) === '/api/stores/' + STORE_PUBLIC_ID, route => route.fulfill({ json: {
        success: true, data: { ...store, bookingType, sessionTimes: bookingType === 'SESSION' ? ['10:00', '11:00', '14:00', '15:00'] : [] },
    } }));
    await page.addInitScript(() => {
        const scroll = Element.prototype.scrollIntoView;
        window.consentScrolls = [];
        Element.prototype.scrollIntoView = function (options) {
            if (this.matches('.reserve-reservation-consent')) window.consentScrolls.push(options.behavior);
            return scroll.call(this, options);
        };
    });
    await page.goto('/stores?view=list');
    await page.locator('.reserve-store-list-row-link').filter({ hasText: store.name }).first().click();
    return fixture;
}

async function selectDate(page) {
    const date = await page.evaluate(() => {
        const future = new Date();
        future.setDate(future.getDate() + 1);
        return { nextMonth: future.getMonth() !== new Date().getMonth(), label: `${future.getMonth() + 1}월 ${future.getDate()}일` };
    });
    await page.locator('.reserve-cal-trigger').click();
    const calendar = page.getByRole('dialog', { name: '예약 날짜 선택' });
    if (date.nextMonth) await calendar.getByRole('button', { name: '다음 달', exact: true }).click();
    await calendar.getByRole('button', { name: date.label, exact: true }).click();
    await expect(calendar).toBeHidden();
}

test('날짜와 회차를 선택한 뒤에만 첫 미동의 항목으로 안내하고 동의 후 입장해요', async ({ page, isMobile }) => {
    const fixture = await openBooking(page, isMobile, 'SESSION');
    const submit = page.getByRole('button', { name: '예약 신청하기', exact: true });
    const conditions = page.getByRole('checkbox', { name: /예약·취소·환불 조건/ });
    const privacy = page.getByRole('checkbox', { name: /가게에 예약 정보를 제공/ });
    const error = page.getByText('예약 조건과 개인정보 제공 안내를 확인하고 동의해주세요.', { exact: true });
    await expect(conditions).toBeEnabled();
    await submit.click();
    await expect(page.getByText('날짜를 선택해주세요.', { exact: true }).first()).toBeVisible();
    expect(await page.evaluate(() => window.consentScrolls)).toEqual([]);
    await selectDate(page);
    const session = page.locator('.rsv-time-pill').filter({ hasText: '14:00' });
    await expect(session).toBeEnabled();
    await submit.click();
    await expect(page.getByText('시간을 선택해주세요.', { exact: true }).first()).toBeVisible();
    expect(await page.evaluate(() => window.consentScrolls)).toEqual([]);
    await session.click();
    await expect(session).toHaveAttribute('aria-pressed', 'true');
    if (!isMobile) await page.locator('.reserve-booking-panel-fields').evaluate(el => { el.scrollTop = 0; });
    await submit.click();
    await expect(conditions).toBeFocused();
    await expect(conditions).toBeInViewport();
    await expect(privacy).toBeInViewport();
    await expect(error).toBeInViewport({ ratio: 0.98 });
    expect(await page.evaluate(() => window.consentScrolls)).toEqual(['smooth']);
    await conditions.check();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await submit.click();
    await expect(privacy).toBeFocused();
    expect(await page.evaluate(() => window.consentScrolls)).toEqual(['smooth', 'instant']);
    expect(fixture.joins).toBe(0);
    await privacy.check();
    await expect(error).toBeHidden();
    await submit.click();
    await expect(page.getByRole('dialog', { name: '예약 입장 대기' }).getByText('3번째')).toBeVisible();
    expect(fixture.joins).toBe(1);
    expect(fixture.reservations).toHaveLength(0);
    expect(fixture.errors).toEqual([]);
});

test('날짜만 받는 가게의 자동 입력 시간은 회차 선택으로 처리하지 않아요', async ({ page, isMobile }) => {
    const fixture = await openBooking(page, isMobile, 'DAY');
    await expect(page.getByRole('checkbox', { name: /예약·취소·환불 조건/ })).toBeEnabled();
    await selectDate(page);
    await expect(page.getByText('이 가게는 날짜만 선택하면 돼요', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: '예약 신청하기', exact: true }).click();
    await expect(page.getByText('예약 조건과 개인정보 제공 안내를 확인하고 동의해주세요.', { exact: true })).toBeVisible();
    expect(await page.evaluate(() => window.consentScrolls)).toEqual([]);
    expect(fixture.joins).toBe(0);
    expect(fixture.reservations).toHaveLength(0);
    expect(fixture.errors).toEqual([]);
});

test('대화 탭의 달력은 목록과 함께 전환되고 닫기 버튼은 고정돼요', async ({ page, isMobile }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    const fixture = await installReleasePreview(page);
    await page.goto('/');
    if (isMobile) await page.getByRole('link', { name: '메시지', exact: true }).click();
    else await page.locator('.reserve-chat-launcher').click();
    const surface = page.locator(isMobile ? '.reserve-messages-page' : '.reserve-chat-panel');
    const messenger = surface.locator('.reserve-messenger');
    const tab = name => messenger.getByRole('button', { name, exact: true });
    const close = surface.getByRole('button', { name: '메시지 닫기', exact: true });
    await expect(close).toBeVisible();
    const calendar = messenger.locator('.reserve-messenger-notification-shortcut');
    await page.evaluate(() => {
        window.tabMotions = [];
        const animate = Element.prototype.animate;
        Element.prototype.animate = function (frames, options) {
            const motion = animate.call(this, frames, options);
            if (this.matches('.reserve-messenger-list, .reserve-messenger-notification-shortcut, [aria-label="메시지 닫기"]')) {
                window.tabMotions.push({ target: this.matches('.reserve-messenger-list') ? 'list'
                    : this.matches('.reserve-messenger-notification-shortcut') ? 'calendar' : 'close', frames, duration: options.duration });
            }
            return motion;
        };
    });
    await tab('대화').click();
    await expect(calendar).toBeVisible();
    await expect(tab('알림 대화 숨기기')).toBeEnabled();
    await tab('알림 대화 숨기기').click();
    await expect(tab('알림 대화 표시하기')).toBeVisible();
    await tab('알림 대화 표시하기').click();
    await tab('홈').click();
    await expect(calendar).toHaveCount(0);
    await expect(close).toBeEnabled();
    const motions = await page.evaluate(() => window.tabMotions);
    const list = motions.filter(m => m.target === 'list');
    expect(list.map(m => m.duration)).toEqual([180, 110]);
    expect(motions.filter(m => m.target === 'calendar')).toEqual(list.map(m => ({ ...m, target: 'calendar' })));
    expect(motions.some(m => m.target === 'close')).toBe(false);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await tab('대화').click();
    await expect(calendar).toBeVisible();
    await tab('설정').click();
    await expect(tab('알림 보기')).toBeVisible();
    await tab('홈').click();
    await expect(calendar).toHaveCount(0);
    await expect(close).toBeEnabled();
    expect(await page.evaluate(() => window.tabMotions)).toEqual(motions);
    expect(fixture.errors).toEqual([]);
});
