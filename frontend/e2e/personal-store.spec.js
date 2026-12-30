import { test, expect } from '@playwright/test';
import { canonicalApiPath } from '../src/api/apiVersion.js';

const member = { id: 41, name: '공간 운영 예시', email: 'host@example.invalid', role: 'USER', termsAgreed: true };
const space = {
    id: 77, ownerId: 41, name: '다락 독서 모임', category: '공간', serviceDomain: 'POPUP',
    address: '서울특별시 마포구 예시로 12', zipCode: '04000', phone: '02-0000-0000',
    openTime: '09:00', closeTime: '18:00', personalRegistration: true, mainImageUrl: '/images/discovery-v3/popup-cover.webp',
    autoApprovalEnabled: true, autoCompletionEnabled: true, reservationEnabled: true, waitingIntakeMode: 'OFF',
    emailNotificationEnabled: false, noShowDeposit: 0, detailImageUrls: [], closedDays: [], closedDates: [],
};
const nextStep = page => page.getByRole('button', { name: '다음', exact: true }).click();

test('일반 회원은 무료 공간 한 곳만 등록하고 사업자 기능 없이 수정해요', async ({ page }) => {
    const submitted = [];
    const updates = [];
    let current = space;
    const reads = [];
    const readFields = async request => {
        const body = new Response(request.postDataBuffer(), { headers: { 'content-type': request.headers()['content-type'] } });
        return Object.fromEntries(await body.formData());
    };
    await page.route('**/api/**', async route => {
        const request = route.request();
        if (request.resourceType() === 'eventsource') return route.fulfill({ status: 204 });
        const path = canonicalApiPath(new URL(request.url()).pathname);
        if (!path.startsWith('/api/')) return route.continue();
        const ok = data => route.fulfill({ json: { success: true, data } });
        if (path === '/api/auth/session') return ok({ member, refreshPossible: false });
        if (path === '/api/member/me') return ok(member);
        if (path === '/api/stores/my') return ok(submitted.length ? [current] : []);
        if (path === '/api/stores/77/edit') return ok(current);
        if (path === '/api/reservations/personal-space') {
            reads.push(new URL(request.url()).searchParams.get('storeId'));
            return ok([
                { time: '09:00', reservationCount: 1, guestCount: 3, remainingCapacity: 5, available: true },
                { time: '10:00', reservationCount: 3, guestCount: 8, remainingCapacity: 0, available: false },
            ]);
        }
        if (path === '/api/stores/77' && request.method() === 'PUT') {
            const values = await readFields(request);
            updates.push(values);
            current = { ...current, name: values.name };
            return ok(current);
        }
        if (path === '/api/stores' && request.method() === 'POST') {
            submitted.push(await readFields(request));
            return ok(space);
        }
        if (path === '/api/address/store-search') {
            expect(request.method()).toBe('POST');
            expect(request.postDataJSON()).toEqual({ query: '서울특별시 마포구' });
            return ok([{ roadAddress: space.address, jibunAddress: space.address, zipCode: space.zipCode, buildingName: '' }]);
        }
        if (path.endsWith('/unread')) return ok(0);
        return ok({ content: [], page: { size: 10, number: 0, totalElements: 0, totalPages: 0 } });
    });
    await page.goto('/store/register');
    await expect(page.getByText('일반 회원은 무료 예약을 받는 공간 한 곳만 등록할 수 있어요.')).toBeVisible();
    const autoSave = page.getByRole('switch', { name: '공간 자동 임시저장' });
    await expect(autoSave).toHaveAttribute('aria-checked', 'false');
    await autoSave.click();
    await expect(autoSave).toHaveAttribute('aria-checked', 'true');
    await page.getByRole('group', { name: '예약 방식', exact: true }).getByRole('button', { name: '시간대', exact: true }).click();
    await nextStep(page);
    await page.getByLabel('영업 시간', { exact: true }).click();
    const hours = page.getByRole('dialog', { name: '시간 범위 선택' });
    await hours.getByRole('textbox', { name: '시작 시간 직접 입력' }).fill('09:00');
    await hours.getByRole('textbox', { name: '종료 시간 직접 입력' }).fill('18:00');
    await hours.getByRole('button', { name: '선택 완료' }).click();
    await nextStep(page);
    await expect(page.getByRole('heading', { name: '예약을 어떤 규칙으로 받을까요?' })).toBeVisible();
    await expect(page.getByRole('switch', { name: /자동 승인|예약 알림 메일/ })).toHaveCount(0);
    await nextStep(page);
    await expect(page.getByText('주소와 연락처는 공간 상세에 공개돼요.')).toBeVisible();
    await page.getByPlaceholder('공간 이름').fill(space.name);
    await page.getByLabel('주소', { exact: true }).fill('서울특별시 마포구');
    await page.getByRole('option').click();
    await page.getByLabel('연락처', { exact: true }).fill(space.phone);
    await page.getByPlaceholder('공간을 소개해주세요').fill('책을 좋아하는 이웃과 함께 읽고 이야기하는 무료 모임 공간이에요.');
    await page.locator('.reserve-onboarding-step:not([hidden]) input[type="file"]').first().setInputFiles('public/images/discovery-v3/popup-cover.webp');
    await nextStep(page);
    await expect(page.getByRole('heading', { name: '손님에게 이렇게 보여요.' })).toBeVisible();
    await expect(page.getByRole('region', { name: '공간 상세 미리보기', exact: true })).toBeVisible();
    await expect(page.getByText('공간 상세 미리보기', { exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: '임시저장', exact: true }).click();
    await expect(page.getByText(/임시저장됨/)).toBeVisible();
    await page.goto('/drafts?tab=stores');
    await expect(page.getByRole('heading', { name: '공간 등록·수정' })).toBeVisible();
    await expect(page.getByRole('link', { name: '가게 소식·혜택' })).toHaveCount(0);
    const resume = page.getByRole('link', { name: space.name + ' 이어서 작성' });
    await resume.hover();
    await expect(resume).toHaveCSS('text-decoration-line', 'none');
    await resume.click();
    await expect(page.getByRole('region', { name: '공간 상세 미리보기', exact: true })).toBeVisible();
    await expect(page.getByText('공간 상세 미리보기', { exact: true })).toHaveCount(0);
    expect(submitted).toHaveLength(0);
    await page.getByRole('button', { name: '등록 완료', exact: true }).click();
    await expect(page.getByRole('heading', { name: '내 공간 관리' })).toBeVisible();
    expect(submitted).toHaveLength(1);
    expect(submitted[0]).toMatchObject({
        serviceDomain: 'POPUP', category: '공간', noShowDeposit: '0', waitingIntakeMode: 'OFF',
        reservationEnabled: 'true', autoApprovalEnabled: 'true', autoCompletionEnabled: 'true',
        emailNotificationEnabled: 'false', allowLatePayment: 'false',
    });
    expect(submitted[0]).not.toHaveProperty('personalRegistration');
    await page.getByRole('button', { name: space.name + ' 수정', exact: true }).click();
    await expect(page.getByRole('heading', { name: '무엇을 수정하시겠어요?' })).toBeVisible();
    await expect(page.getByRole('button', { name: /웨이팅|노쇼 예약금|취소·환불/ })).toHaveCount(0);
    await page.getByRole('group', { name: '수정할 항목' }).getByRole('button', { name: '소개·사진', exact: true }).click();
    await page.getByPlaceholder('공간 이름').fill('다락 주말 독서 모임');
    await page.getByRole('button', { name: '미리보기', exact: true }).click();
    await page.getByRole('button', { name: '수정 완료', exact: true }).click();
    await expect(page.getByRole('button', { name: '다락 주말 독서 모임 수정', exact: true })).toBeVisible();
    expect(updates).toHaveLength(1);
    expect(updates[0]).toMatchObject({
        name: '다락 주말 독서 모임', noShowDeposit: '0', waitingIntakeMode: 'OFF',
        autoApprovalEnabled: 'true', emailNotificationEnabled: 'false',
    });
    expect(updates[0]).not.toHaveProperty('personalRegistration');
    await page.goto('/store/register');
    await expect(page.getByText('일반 회원은 공간을 한 곳만 등록할 수 있어요.')).toBeVisible();
    expect(submitted).toHaveLength(1);
    await page.getByRole('button', { name: '내 계정 메뉴 열기' }).click();
    await page.getByRole('menuitem', { name: /내 공간 관리$/ }).click();
    await expect(page.getByRole('heading', { name: '내 공간 관리' })).toBeVisible();
    const mobileMenu = page.getByRole('button', { name: '내 공간 메뉴 열기' });
    if (await mobileMenu.isVisible()) await mobileMenu.click();
    await page.getByRole('link', { name: '예약 현황' }).click();
    const rows = page.locator('.reserve-space-table tbody tr.ant-table-row');
    await expect(rows.first()).toContainText('09:00');
    await expect(rows.first().locator('td').last()).toHaveCSS('text-align', 'center');
    await page.getByRole('button', { name: '예약 현황 필터' }).click();
    await page.getByRole('radiogroup', { name: '예약 현황 정렬' }).getByRole('radio', { name: '예약 많은 순' }).click();
    await expect(rows.first()).toContainText('09:00');
    await page.getByRole('dialog', { name: '필터' }).getByRole('button', { name: '적용' }).click();
    await expect(rows.first()).toContainText('10:00');
    await expect(rows.first()).toContainText('마감');
    expect(reads).toEqual(['77']);
    await expect(page.getByRole('button', { name: '일정 수정' })).toHaveCount(0);
    if (await mobileMenu.isVisible()) await mobileMenu.click();
    await page.getByRole('link', { name: '공간 관리', exact: true }).click();
    await page.getByRole('button', { name: '다락 주말 독서 모임 수정', exact: true }).click();
    await page.getByRole('group', { name: '수정할 항목' }).getByRole('button', { name: '영업 일정', exact: true }).click();
    await expect(page.getByRole('heading', { name: '언제 공간을 운영하시나요?' })).toBeVisible();
});
