import process from 'node:process';
import { expect, test } from './fixtures/releaseTest';
import { canonicalApiPath } from '../src/api/apiVersion.js';

test('보호자 동의 시연은 로컬에서만 열리고 가입·저장·발송 요청을 하지 않아요', { tag: '@release-smoke' }, async ({ page, baseURL }) => {
    const writes = [];
    const origin = new URL(baseURL).origin;
    await page.route(url => url.origin !== origin, route => route.abort());
    await page.route('**/api/**', route => {
        const path = canonicalApiPath(new URL(route.request().url()).pathname);
        if (!path.startsWith('/api/')) return route.continue();
        if (route.request().method() !== 'GET') writes.push(path);
        const data = path === '/api/auth/session' ? { member: null, refreshPossible: false } : null;
        return route.fulfill({ json: { success: true, data } });
    });
    await page.addInitScript(() => {
        window.locationRequests = 0;
        for (const name of ['getCurrentPosition', 'watchPosition']) {
            Object.defineProperty(navigator.geolocation, name, { value: () => ++window.locationRequests });
        }
    });
    await page.goto('/signup?consent-preview=1');
    const button = name => page.getByRole('button', { name, exact: true });
    const checkbox = name => page.getByRole('checkbox', { name });
    const child = button('만 14세 미만');
    if (process.env.RESERVE_E2E_DIST === 'true') {
        await expect(page.getByPlaceholder('이메일 주소', { exact: true })).toBeVisible();
        await expect(child).toHaveCount(0);
    } else {
        await child.click();
        await expect(button('보호자 동의 요청')).toBeDisabled();
        await checkbox('전체 동의하기').check();
        await page.getByRole('link', { name: /이메일 마케팅 수신.*보기/ }).click();
        await expect(page.locator('#marketing')).toBeVisible();
        await page.goBack();
        await expect(checkbox('전체 동의하기')).toBeChecked();
        const expectStep = async name => {
            const heading = page.getByRole('heading', { name, exact: true });
            await expect(heading).toBeVisible();
            await expect.poll(() => heading.evaluate(el =>
                document.activeElement === el.parentElement
                && el.getBoundingClientRect().top >= document.querySelector('header').getBoundingClientRect().bottom,
            )).toBe(true);
        };
        await page.evaluate(() => window.scrollTo({ top: 82, behavior: 'instant' }));
        await button('보호자 동의 요청').click();
        const review = async joining => {
            await expectStep('보호자 메일');
            await expect(button('동의 회신')).toBeDisabled();
            await checkbox(/법정대리인으로서/).check();
            if (joining) await checkbox(/광고성 이메일 수신에 동의/).check();
            await button('동의 회신').click();
            await expectStep('법정대리인 확인');
            await checkbox('회신자 본인 확인').check();
            const next = button(joining ? '인증 단계로' : '위치 이용하기');
            await expect(next).toBeDisabled();
            await checkbox('아동과 법정대리인 관계 확인').check();
            await next.click();
        };
        await review(true);
        await button('이메일 인증 시연').click();
        for (const [action, reason] of [
            ['만료 시연', '위치 이용 동의 요청이 만료됐어요.'],
            ['동의 거절', '보호자가 위치 이용에 동의하지 않았어요.'],
            ['검토 중단', '위치 이용을 위한 법정대리인 관계 검토를 중단했어요.'],
        ]) {
            await button('거리순 이용 시연').click();
            await button('동의하고 요청').click();
            if (action === '검토 중단') {
                await checkbox(/법정대리인으로서/).check();
                await button('동의 회신').click();
            }
            await button(action).click();
            await expect(page.getByText(reason, { exact: true })).toBeVisible();
            await expect(page.getByText('광고성 이메일 · 수신 동의')).toBeVisible();
            await expect(page.getByText('현재 위치 · 미사용')).toBeVisible();
        }
        await button('거리순 이용 시연').click();
        await page.getByRole('radio', { name: '저장한 위치' }).click();
        await button('동의하고 요청').click();
        await review(false);
        const notice = button('정기 메일 보기');
        const settings = button('메일 수신 설정');
        const marketing = page.getByRole('switch', { name: '이메일 마케팅 수신', exact: true });
        await notice.click();
        await expect(page.getByText('2년 정기 메일 시연', { exact: true })).toBeVisible();
        await expect(page.getByText('예시 날짜 · 2026년 12월 2일')).toBeVisible();
        await expect(page.getByText('[RESERVE] 광고성 이메일 수신동의 확인 안내', { exact: true })).toBeVisible();
        await expect(page.getByText('2025년 1월 1일에 RESERVE의 광고성 이메일 수신에 동의하셨어요.')).toBeVisible();
        await expect(page.getByText('수신동의를 유지하려면 별도 조치가 필요하지 않아요.')).toBeVisible();
        await expect(page.getByText('마이페이지 → 내 정보 수정 → 설정에서')).toBeVisible();
        await expect(page.getByText('‘이메일 마케팅 수신’을 끄면 동의가 철회돼요.')).toBeVisible();
        await expect(marketing).toHaveCount(0);
        await button('돌아가기').click();
        await expect(page.getByText('광고성 이메일 · 수신 동의')).toBeVisible();
        await settings.click();
        await expect(marketing).toBeChecked();
        await button('돌아가기').click();
        await notice.click();
        await settings.click();
        await expect(marketing).toBeChecked();
        await marketing.click();
        await expect(page.getByText('광고성 이메일 · 수신 거부 완료')).toBeVisible();
        await expect(page.getByText('저장한 위치 · 이용 동의')).toBeVisible();
        await button('위치 동의 철회').click();
        await expect(page.getByText('위치 이용 동의를 철회했어요.')).toBeVisible();
        await expect(page.getByText('현재 위치 · 미사용')).toBeVisible();
        await button('거리순 이용 시연').click();
        await button('동의하고 요청').click();
        await review(false);
        await expect(page.getByText('현재 위치 · 이용 동의')).toBeVisible();
        await expect(page.getByText('광고성 이메일 · 수신 거부 완료')).toBeVisible();
        await expect(page.getByText('위치 이용 동의를 철회했어요.')).toHaveCount(0);
        await expect(notice).toHaveCount(0);
        await expect(settings).toHaveCount(0);

        await button('처음부터').click();
        await expectStep('연령 확인');
        await button('만 14세 이상').click();
        await checkbox('서비스 이용약관').check();
        await checkbox('개인정보 처리방침').check();
        await button('인증 단계로').click();
        await button('이메일 인증 시연').click();
        await expect(page.getByText('광고성 이메일 · 미동의')).toBeVisible();
        await expect(notice).toHaveCount(0);
        await expect(settings).toHaveCount(0);
    }
    expect(writes).toEqual([]);
    expect(await page.evaluate(() => window.locationRequests)).toBe(0);
});
