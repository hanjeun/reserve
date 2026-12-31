import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { currentSession } from '../../api/sessionScope';
import useMemberPlan from '../../hooks/useMemberPlan';
import reservationService from '../../services/reservationService';
import waitingService from '../../services/waitingService';
import storeService from '../../services/storeService';
import { prepareStoreTransfer, storePreview, takeStoreTransfer } from '../../utils/assistantStoreTransfer';
import { planAssistantTask } from '../../utils/assistantTasks';
import AssistantBusinessTask from './AssistantBusinessTask';

const state = vi.hoisted(() => ({}));
vi.mock('../../store/useAuthStore', () => ({ default: Object.assign(select => select(state), { getState: () => state }) }));
vi.mock('../../hooks/useMemberPlan', () => ({ default: vi.fn() }));
vi.mock('../../services/reservationService', () => ({ default: {
    getStoreReservations: vi.fn(async () => ({ content: [] })), getBusinessCustomers: vi.fn(async () => ({ content: [] })),
    getBusinessCustomerHistory: vi.fn(), getNoShowMembers: vi.fn(), approveReservation: vi.fn(), completeReservation: vi.fn(),
    rejectReservation: vi.fn(), storeCancelReservation: vi.fn(),
} }));
vi.mock('../../services/waitingService', () => ({ default: {
    getBoard: vi.fn(async storeId => ({ storeId, businessDate: '2030-01-08', waitingPaused: false, entries: [] })),
    create: vi.fn(), updateStatus: vi.fn(),
} }));
vi.mock('../../services/storeService', () => ({ default: {
    getMyStores: vi.fn(), getStoreForEdit: vi.fn(), toggleAutoApproval: vi.fn(), getClosureReadiness: vi.fn(),
    getStatistics: vi.fn(), getMyStoreComparison: vi.fn(), getActiveReservationsCount: vi.fn(), deleteStore: vi.fn(),
} }));
vi.mock('../common/FormSelect', () => ({ default: props => <select aria-label={props['aria-label']} value={props.value ?? ''}
    onChange={event => props.onChange(props.options.find(row => String(row.value) === event.target.value).value)}>
    <option value="">선택</option>{props.options.map(row => <option key={row.value} value={row.value}>{row.label}</option>)}
</select> }));

const one = { id: 4, publicId: 'abcde123-0000-4000-8000-123456789abc', ownerId: 31, name: '첫 가게',
    personalRegistration: false, reservationEnabled: true, autoApprovalEnabled: false, status: 'ACTIVE',
    openTime: '09:00:00', closeTime: '21:00', closedDays: [2], waitingIntakeMode: 'REMOTE', phone: '비공개 연락처' };
const two = { ...one, id: 6, name: '둘째 가게', publicId: 'abcde123-0000-4000-8000-123456789def' };
const click = name => fireEvent.click(screen.getByRole('button', { name }));
const clients = [];

beforeEach(() => {
    vi.resetAllMocks();
    Object.assign(state, { user: { id: 31, role: 'ADMIN' }, sessionRevision: currentSession().epoch, isLoggedIn: true });
    storeService.getMyStores.mockResolvedValue([one]);
    storeService.getStoreForEdit.mockResolvedValue(one);
    storeService.getActiveReservationsCount.mockResolvedValue(3);
    useMemberPlan.mockReturnValue({ data: { business: true, pro: true } });
});
afterEach(() => {
    cleanup();
    clients.splice(0).forEach(client => client.clear());
    vi.restoreAllMocks();
});

function open(question, options = {}) {
    const task = planAssistantTask(question).task;
    const client = new QueryClient();
    clients.push(client);
    const onNavigate = vi.fn();
    const view = render(<QueryClientProvider client={client}><MemoryRouter>
        <AssistantBusinessTask kind={task.kind} memberId={31} revision={currentSession().epoch} task={task}
            onNavigate={onNavigate} {...options} />
    </MemoryRouter></QueryClientProvider>);
    return { ...view, client, onNavigate, task };
}

it('가게를 선택한 뒤 취소할 수 있고 최종 확인 한 번에만 기존 승인 방식을 함께 보내요', async () => {
    storeService.getMyStores.mockResolvedValue([one, two]);
    storeService.getStoreForEdit.mockResolvedValue(two);
    const saved = { ...two, autoApprovalEnabled: true };
    storeService.toggleAutoApproval.mockImplementation(async () => {
        storeService.getMyStores.mockResolvedValue([one, saved]);
        return saved;
    });
    const { client } = open('내 가게 자동 승인 변경해줘');
    const select = await screen.findByRole('combobox', { name: '관리할 가게' });
    expect(screen.queryByRole('button', { name: '자동 승인 켜기' })).toBeNull();
    fireEvent.change(select, { target: { value: '6' } });
    click('자동 승인 켜기');
    expect(screen.getByText('둘째 가게 · 직접 승인 → 자동 승인')).toBeVisible();
    click('취소');
    expect(storeService.getStoreForEdit).not.toHaveBeenCalled();
    click('자동 승인 켜기');
    const apply = screen.getByRole('button', { name: '변경하기' });
    expect(apply.previousElementSibling).toBe(screen.getByRole('button', { name: '취소' }));
    fireEvent.click(apply);
    fireEvent.click(apply);
    expect(await screen.findByText('예약을 자동 승인으로 변경했어요.')).toBeVisible();
    expect(storeService.getStoreForEdit).toHaveBeenCalledWith(6);
    expect(storeService.toggleAutoApproval).toHaveBeenCalledExactlyOnceWith(6, true, false);
    expect(JSON.stringify(client.getQueryCache().getAll().map(query => query.state.data))).not.toContain('비공개 연락처');
});

it.each([{ autoApprovalEnabled: true }, { ownerId: 32 }, { status: 'BANNED' }, { reservationEnabled: false },
    { personalRegistration: true }, { id: 6 }, { name: '바뀐 가게' }])('확인 중 가게 정보가 달라지면 쓰지 않아요 %o', async changed => {
    storeService.getStoreForEdit.mockResolvedValue({ ...one, ...changed });
    open('내 가게 예약 정책');
    fireEvent.click(await screen.findByRole('button', { name: '자동 승인 켜기' }));
    click('변경하기');
    expect(await screen.findByRole('alert')).toHaveTextContent('변경을 확인하지 못했어요');
    expect(storeService.toggleAutoApproval).not.toHaveBeenCalled();
});

it.each(['계정', '만료', '닫기'])('재조회 중 %s 상태가 바뀌면 저장하지 않아요', async scenario => {
    let resolve;
    storeService.getStoreForEdit.mockReturnValue(new Promise(done => { resolve = done; }));
    const { task, unmount } = open('예약 정책');
    fireEvent.click(await screen.findByRole('button', { name: '자동 승인 켜기' }));
    click('변경하기');
    await waitFor(() => expect(storeService.getStoreForEdit).toHaveBeenCalledOnce());
    if (scenario === '계정') state.sessionRevision += 1;
    if (scenario === '만료') vi.spyOn(Date, 'now').mockReturnValue(task.expiresAt + 1);
    if (scenario === '닫기') unmount();
    await act(async () => { resolve(one); });
    expect(storeService.toggleAutoApproval).not.toHaveBeenCalled();
});

it('저장 시점 충돌을 성공으로 표시하거나 재시도하지 않아요', async () => {
    storeService.toggleAutoApproval.mockRejectedValue({ status: 409 });
    open('자동 승인 켜줘');
    fireEvent.click(await screen.findByRole('button', { name: '자동 승인 켜기' }));
    click('변경하기');
    expect(await screen.findByRole('alert')).toHaveTextContent('예약 설정이 바뀌었어요');
    expect(storeService.toggleAutoApproval).toHaveBeenCalledOnce();
    expect(screen.queryByText(/변경했어요/)).toBeNull();
});

it.each([['자동 승인 켜줘', true, '자동 승인'], ['자동 승인 꺼줘', false, '직접 승인']])(
    '%s 요청이 이미 반영된 상태면 반대 작업을 제안하지 않아요', async (question, enabled, label) => {
        storeService.getMyStores.mockResolvedValue([{ ...one, autoApprovalEnabled: enabled }]);
        open(question);
        expect(await screen.findByText('이미 ' + label + '으로 설정되어 있어요.')).toBeVisible();
        expect(screen.queryByRole('button')).toBeNull();
        expect(storeService.toggleAutoApproval).not.toHaveBeenCalled();
    },
);

it('이름이 같은 가게는 선택과 최종 확인 모두에서 주소로 구분해요', async () => {
    storeService.getMyStores.mockResolvedValue([{ ...one, address: '가로길' }, { ...two, name: one.name, address: '세로길' }]);
    open('자동 승인 켜줘');
    const select = await screen.findByRole('combobox');
    expect(screen.getByRole('option', { name: '첫 가게 · 세로길' })).toBeVisible();
    fireEvent.change(select, { target: { value: '6' } });
    click('자동 승인 켜기');
    expect(screen.getByText('첫 가게 · 세로길 · 직접 승인 → 자동 승인')).toBeVisible();
});

it('현재 계정과 다른 요청이면 가게도 조회하지 않아요', () => {
    open('내 가게', { memberId: 22 });
    expect(storeService.getMyStores).not.toHaveBeenCalled();
    expect(screen.getByRole('status')).toHaveTextContent('계정');
});

it('종료를 막는 항목을 확인해도 가게를 삭제하지 않아요', async () => {
    storeService.getClosureReadiness.mockResolvedValue({ canClose: false, unresolvedReservations: 1, activeAdvertisements: 0,
        unresolvedRefunds: 2, openPaymentIssues: 0, unfinishedWebhooks: 0 });
    open('내 가게 영업 종료');
    expect(await screen.findByText('미처리 환불 · 2건')).toBeVisible();
    expect(screen.getByText('미처리 예약 · 1건')).toBeVisible();
    expect(screen.getByRole('link')).toHaveAttribute('href', '/my-stores');
    expect(storeService.deleteStore).not.toHaveBeenCalled();
});

it('최근 30일의 예약 통계를 요약하고 승인 대기 건에 맞춰 제안해요', async () => {
    storeService.getStatistics.mockResolvedValue({ statusBreakdown: { PENDING: 2, COMPLETED: 4 }, totalDepositRevenue: 15000 });
    open('내 가게 운영 분석');
    expect(await screen.findByText(/예약 6건 · 방문 완료 4건/)).toBeVisible();
    expect(screen.getByText(/승인 대기 2건/)).toBeVisible();
    expect(screen.getByText('환불 차감 후 예약금 · 15,000원')).toBeVisible();
    expect(storeService.getStatistics).toHaveBeenCalledWith(4, '30d');
});

it('통계 질문과 기간 선택에 따라 집계와 상세 화면의 기간을 함께 바꿔요', async () => {
    storeService.getStatistics.mockResolvedValue({ statusBreakdown: { COMPLETED: 2, NO_SHOW: 1 },
        reservationTrend: [{ date: '2026-01-01', value: 1 }, { date: '2026-01-02', value: 2 }] });
    open('최근 7일 내 가게 통계');
    expect(await screen.findByText('최근 7일 · 예약 3건 · 방문 완료 2건')).toBeVisible();
    expect(screen.getByText('예약이 가장 많았던 날 · 2026-01-02 · 2건')).toBeVisible();
    expect(storeService.getStatistics).toHaveBeenCalledWith(4, '7d');
    fireEvent.click(screen.getByRole('radio', { name: '90일' }));
    expect(await screen.findByText('최근 90일 · 예약 3건 · 방문 완료 2건')).toBeVisible();
    expect(storeService.getStatistics).toHaveBeenCalledWith(4, '90d');
    expect(screen.getByRole('link')).toHaveAttribute('href', '/business?tab=analytics&statisticsStore=4&statisticsRange=90d');
    fireEvent.click(screen.getByRole('radio', { name: '90일' }));
    expect(await screen.findByText('최근 30일 · 예약 3건 · 방문 완료 2건')).toBeVisible();
    expect(screen.getByRole('radio', { name: '30일' })).toBeChecked();
    expect(storeService.getStatistics).toHaveBeenLastCalledWith(4, '30d');
    expect(screen.getByRole('link')).toHaveAttribute('href', '/business?tab=analytics&statisticsStore=4&statisticsRange=30d');
});

const policyStore = { ...one, bookingType: 'SLOT', reservationSlotMinutes: 30, bookingDeadlineHours: 2, maxCapacityPerSlot: 3 };

it('예약 간격을 바꿀 때 이전 값과 비교하고 확인한 뒤 수정 화면으로 넘겨요', async () => {
    storeService.getMyStores.mockResolvedValue([policyStore]);
    const { onNavigate } = open('내 가게 예약 간격 변경');
    const select = await screen.findByRole('combobox', { name: '시간 선택 간격' });
    fireEvent.change(select, { target: { value: '60' } });
    click('변경 내용 확인');
    expect(screen.getByText('30분 → 1시간')).toBeVisible();
    expect(onNavigate).not.toHaveBeenCalled();
    const link = screen.getByRole('link', { name: '확인하고 수정 화면에 입력' });
    expect(link).toHaveAttribute('href', '/store/4/edit');
    fireEvent.click(link);
    expect(onNavigate).toHaveBeenCalledOnce();
    expect(storeService.toggleAutoApproval).not.toHaveBeenCalled();
});

it.each([
    ['내 가게 정원 변경', 'maxCapacityPerSlot', 5, 'booking-policy'],
    ['예약 마감 설정', 'bookingDeadlineHours', 0, 'booking-policy'],
    ['예약 간격 수정', 'reservationSlotMinutes', 90, 'booking'],
])('%s은 확인한 필드와 수정 단계만 한 번 전달해요', (question, field, value, step) => {
    const scope = { task: planAssistantTask(question).task, memberId: 31, revision: currentSession().epoch };
    const input = { field, value };
    const preview = storePreview(policyStore, input);
    const data = { token: 'policy', scope, input, store: policyStore, preview };
    expect(prepareStoreTransfer(data, state)).toBe(true);
    expect(takeStoreTransfer('policy', state, 'edit', policyStore)).toEqual({
        [field]: value, _onboardingStep: step, _onboardingHistory: ['selection'],
    });
    expect(takeStoreTransfer('policy', state, 'edit', policyStore)).toBeUndefined();
});

it.each([{ bookingType: 'DAY' }, { ownerId: 99 }, { reservationEnabled: false }, { maxCapacityPerSlot: 6 }])(
    '예약 정책 확인 후 가게 조건이 바뀌면 값을 전달하지 않아요 %o', changed => {
        const scope = { task: planAssistantTask('내 가게 정원 변경').task, memberId: 31, revision: currentSession().epoch };
        const input = { field: 'maxCapacityPerSlot', value: 8 };
        const preview = storePreview(policyStore, input);
        expect(prepareStoreTransfer({ token: 'policy', scope, input, store: policyStore, preview }, state)).toBe(true);
        expect(takeStoreTransfer('policy', state, 'edit', { ...policyStore, ...changed })).toBeNull();
    });

it('허용되지 않은 정원·간격·마감 값과 회차 예약의 간격 변경을 거부해요', () => {
    for (const [field, value] of [['maxCapacityPerSlot', 0], ['maxCapacityPerSlot', 1000], ['maxCapacityPerSlot', 1.2],
        ['reservationSlotMinutes', 10], ['bookingDeadlineHours', -1]]) {
        expect(storePreview(policyStore, { field, value }).error).toBeTruthy();
    }
    expect(storePreview({ ...policyStore, bookingType: 'SESSION' }, { field: 'reservationSlotMinutes', value: 60 }).error)
        .toBeTruthy();
});

it('사업자 프로가 아니면 비교 통계를 요청하지 않아요', async () => {
    useMemberPlan.mockReturnValue({ data: { business: true, pro: false } });
    storeService.getMyStores.mockResolvedValue([one, two]);
    open('가게 비교');
    expect(await screen.findByText(/사업자 프로 플랜/)).toBeVisible();
    expect(storeService.getMyStoreComparison).not.toHaveBeenCalled();
});

it('가게 비교는 소유한 공개 식별자의 집계만 표시해요', async () => {
    storeService.getMyStores.mockResolvedValue([one, two]);
    storeService.getMyStoreComparison.mockResolvedValue([{ storePublicId: 'abcde123-0000-4000-8000-123456789123',
        reservations: 1, completed: 1 }]);
    open('가게 비교');
    expect(await screen.findByRole('alert')).toHaveTextContent('최신 정보');
    expect(screen.queryByText(/예약 1건/)).toBeNull();
});

it('프로 가게 비교에서 확인한 이름과 완료 건수를 보여줘요', async () => {
    storeService.getMyStores.mockResolvedValue([one, two]);
    storeService.getMyStoreComparison.mockResolvedValue([
        { storePublicId: one.publicId, reservations: 8, completed: 5 },
        { storePublicId: two.publicId, reservations: 7, completed: 6 },
    ]);
    open('가게 비교');
    expect(await screen.findByText('예약 8건 · 방문 완료 5건')).toBeVisible();
    expect(screen.getByText('예약 7건 · 방문 완료 6건')).toBeVisible();
    expect(storeService.getMyStoreComparison).toHaveBeenCalledWith('30d', expect.any(AbortSignal));
});

it('비교할 가게가 많으면 보이는 부분만 그리고 전체 목록과 같은 집계를 제공해요', async () => {
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockImplementation(function () {
        return this.getAttribute('role') === 'region' ? 260 : 0;
    });
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function () {
        return this.tagName === 'LI' ? 54 : 0;
    });
    const stores = Array.from({ length: 20 }, (_, index) => ({
        ...one, id: index + 1, publicId: crypto.randomUUID(), name: '가상 가게 ' + (index + 1),
    }));
    storeService.getMyStores.mockResolvedValue(stores);
    storeService.getMyStoreComparison.mockResolvedValue(stores.map(row => ({
        storePublicId: row.publicId, reservations: row.id, completed: row.id,
    })));
    open('가게 비교');
    const region = await screen.findByRole('region', { name: '가게 비교 20곳' });
    await waitFor(() => expect(region.querySelector('[aria-posinset="1"]')).toHaveAttribute('aria-setsize', '20'));
    expect(region).toHaveAttribute('tabindex', '0');
    expect(region.querySelectorAll('li').length).toBeLessThan(20);
    expect(region).toHaveTextContent('예약 1건 · 방문 완료 1건');
    Object.defineProperty(region, 'scrollHeight', { configurable: true, value: 1240 });
    fireEvent.scroll(region, { target: { scrollTop: 980 } });
    await waitFor(() => expect(region.querySelector('[aria-posinset="20"]')).toBeInTheDocument());
    expect(region.querySelector('[aria-posinset="1"]')).toBeNull();
    click('전체 목록 펼치기');
    expect(screen.getAllByRole('listitem')).toHaveLength(20);
    expect(screen.getByText('예약 1건 · 방문 완료 1건')).toBeVisible();
    expect(screen.getByText('예약 20건 · 방문 완료 20건')).toBeVisible();
    expect(screen.queryByText(/비공개 연락처/)).toBeNull();
    expect(storeService.getMyStoreComparison).toHaveBeenCalledOnce();
});

it.each([
    ['내 가게', '가게 수정', '/store/4/edit'],
    ['영업 시간 변경', '영업 시간·휴무 수정', '/store/4/edit'],
    ['고객 관리', '고객 관리', '/business?tab=customers&customerStore=4'],
    ['예약 관리', '예약 관리', '/business?tab=reservations&reservationStore=4'],
    ['웨이팅 관리', '웨이팅 관리', '/business?tab=waiting&waitingStore=4'],
    ['가게 소식 관리', '가게 소식 관리', '/business?tab=news&newsStore=4'],
    ['가게 채팅', '채팅 관리', '/business?tab=chat-intro&chatIntroStore=4'],
])('%s에서 소유한 가게의 기존 관리 화면으로 이동해요', async (question, label, path) => {
    const { onNavigate } = open(question);
    const link = await screen.findByRole('link', { name: label });
    expect(link).toHaveAttribute('href', path);
    fireEvent.click(link);
    expect(onNavigate).toHaveBeenCalledOnce();
    expect(onNavigate.mock.calls[0]).toHaveLength(1);
    expect(screen.queryByText('비공개 연락처')).toBeNull();
});

const booking = {
    id: 8, storeId: 4, storePublicId: one.publicId, reservationCode: 'R-20260101-ABCD',
    reservationDate: '2026-01-01', reservationTime: '12:00:00', guestCount: 3, status: 'PENDING',
    personalRegistration: false, depositPaid: false, depositAmount: 0, memberName: '원문 이름', memberEmail: '원문 이메일',
};
const bookingPage = changes => ({ content: [{ ...booking, ...changes }] });
const team = { id: 80, storeId: 4, entryNumber: 5, businessDate: '2026-01-05', partySize: 2, status: 'WAITING', displayName: '원문 이름' };
const board = (...entries) => ({ storeId: 4, businessDate: team.businessDate, entries, waitingPaused: false, waitingIntakeMode: 'REMOTE' });

it('예약 관리에서 지난 내역을 조회하고 처리 검토를 닫으면 선택한 상태와 페이지를 유지해요', async () => {
    reservationService.getStoreReservations.mockImplementation(async ({ status, page }) => ({
        ...bookingPage({ status: status || 'COMPLETED' }), page: { number: page, totalPages: 2 },
    }));
    open('예약 관리');
    expect(await screen.findByText('이용 완료 · 예약금 없음')).toBeVisible();
    const select = screen.getByRole('combobox', { name: '예약 상태' });
    fireEvent.change(select, { target: { value: 'REJECTED' } });
    expect(await screen.findByText('거절됨 · 예약금 없음')).toBeVisible();
    expect(screen.queryByRole('button', { name: /검토/ })).toBeNull();
    fireEvent.change(select, { target: { value: 'UNCONFIRMED' } });
    fireEvent.click(await screen.findByRole('button', { name: '다음' }));
    fireEvent.click(await screen.findByRole('button', { name: /방문 완료 검토/ }));
    expect(screen.getByRole('button', { name: '돌아가기' }).nextElementSibling).toHaveTextContent('방문 완료 확인');
    click('돌아가기');
    expect(await screen.findByRole('button', { name: '이전' })).toBeVisible();
    expect(screen.getByRole('combobox', { name: '예약 상태' })).toHaveValue('UNCONFIRMED');
    expect(reservationService.getStoreReservations).toHaveBeenLastCalledWith(
        expect.objectContaining({ storeId: 4, page: 1, status: 'UNCONFIRMED' }), expect.any(AbortSignal));
    expect(reservationService.completeReservation).not.toHaveBeenCalled();
});

it.each([
    ['예약 승인', 'PENDING', '승인', 'approveReservation', 'CONFIRMED', '예약 확정'],
    ['예약 거절', 'PENDING', '거절', 'rejectReservation', 'REJECTED', '거절됨'],
    ['내 가게 예약 취소', 'CONFIRMED', '예약 취소', 'storeCancelReservation', 'CANCELLED', '취소됨'],
    ['예약 방문 완료', 'CONFIRMED', '방문 완료', 'completeReservation', 'COMPLETED', '이용 완료'],
])('%s 처리 전 고객 개인 정보 없이 최종 확인하고 변경 후 상태를 조회해요', async (question, status, label, method, next, expected) => {
    reservationService.getStoreReservations.mockResolvedValueOnce(bookingPage({ status }))
        .mockResolvedValueOnce(bookingPage({ status })).mockResolvedValue(bookingPage({ status: next }));
    const { client } = open(question);
    fireEvent.click(await screen.findByRole('button', { name: booking.reservationCode + ' ' + label + ' 검토' }));
    const confirm = screen.getByRole('button', { name: label + ' 확인' });
    expect(reservationService[method]).not.toHaveBeenCalled();
    const reason = screen.queryByRole('textbox', { name: '고객에게 전달할 사유' });
    if (['rejectReservation', 'storeCancelReservation'].includes(method)) {
        expect(confirm).toBeDisabled();
        fireEvent.change(reason, { target: { value: '  임시 휴무  ' } });
    }
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    expect(await screen.findByText(booking.reservationCode + ' · 현재 ' + expected + ' 상태예요.')).toBeVisible();
    expect(reservationService[method]).toHaveBeenCalledExactlyOnceWith(8, ...(reason ? ['임시 휴무'] : []));
    expect(reservationService.getStoreReservations).toHaveBeenLastCalledWith(expect.objectContaining({
        storeId: 4, search: booking.reservationCode,
    }), expect.any(AbortSignal));
    expect(JSON.stringify(client.getQueryCache().getAll().map(query => query.state.data))).not.toMatch(/원문|임시 휴무/);
});

it.each([{ depositPaid: true }, { depositAmount: 1000 }, { depositPaid: null }, { depositAmount: null }, { checkedInAt: '2026-01-01T10:00' }])(
    '결제·환불 또는 방문 여부가 얽힌 취소는 기존 예약 관리로 연결해요 %o', async changes => {
        reservationService.getStoreReservations.mockResolvedValue(bookingPage({ status: 'CONFIRMED', ...changes }));
        open('내 가게 예약 취소');
        expect(await screen.findByText(changes.checkedInAt ? /이 예약은 지금 예약 취소/ : /결제 여부와 금액은 예약 관리에서/)).toBeVisible();
        expect(screen.queryByRole('button', { name: /예약 취소 검토/ })).toBeNull();
        expect(screen.getByRole('link', { name: '예약 관리' })).toHaveAttribute('href', '/business?tab=reservations&reservationStore=4');
        expect(reservationService.storeCancelReservation).not.toHaveBeenCalled();
    },
);

it.each([{ guestCount: 5 }, { status: 'CONFIRMED' }, { depositAmount: 500 }, { storeId: 6 }, { storePublicId: two.publicId }])(
    '재조회 중 예약 조건이 바뀌면 처리하지 않아요 %o', async changes => {
        reservationService.getStoreReservations.mockResolvedValueOnce(bookingPage({})).mockResolvedValue(bookingPage(changes));
        open('예약 승인');
        fireEvent.click(await screen.findByRole('button', { name: /승인 검토/ }));
        click('승인 확인');
        expect(await screen.findByRole('alert')).toHaveTextContent('처리하지 않았어요');
        expect(reservationService.approveReservation).not.toHaveBeenCalled();
    },
);

it('승인 응답이 비고 목록에서도 성공을 확인하지 못하면 자동으로 다시 쓰지 않아요', async () => {
    reservationService.getStoreReservations.mockResolvedValue(bookingPage({}));
    open('예약 승인');
    fireEvent.click(await screen.findByRole('button', { name: /승인 검토/ }));
    click('승인 확인');
    expect(await screen.findByRole('alert')).toHaveTextContent('처리 결과를 확인하지 못했어요');
    expect(reservationService.approveReservation).toHaveBeenCalledOnce();
});

it('영업일과 번호 순서대로 첫 팀만 호출하고 늦게 응답하면 현재 명단에서 확인해요', async () => {
    const earlier = { ...team, businessDate: '2026-01-04', entryNumber: 9, id: 77 };
    const list = board(team, earlier);
    waitingService.getBoard.mockResolvedValueOnce(list).mockResolvedValueOnce(list)
        .mockResolvedValue(board(team, { ...earlier, status: 'CALLED' }));
    waitingService.updateStatus.mockRejectedValue(new Error('No response'));
    open('웨이팅 호출');
    fireEvent.click(await screen.findByRole('button', { name: /9번 · 2명 호출/ }));
    expect(waitingService.updateStatus).not.toHaveBeenCalled();
    click('호출 확인');
    expect(await screen.findByText('2026-01-04 · 9번 · 호출됨')).toBeVisible();
    expect(waitingService.updateStatus).toHaveBeenCalledExactlyOnceWith(4, 77, 'CALLED', expect.any(AbortSignal));
});

it('호출 전에 순서가 바뀐 팀을 건너뛰지 않아요', async () => {
    waitingService.getBoard.mockResolvedValueOnce(board(team)).mockResolvedValue(board(team, { ...team, id: 2, entryNumber: 2 }));
    open('웨이팅 호출');
    fireEvent.click(await screen.findByRole('button', { name: /5번 · 2명 호출/ }));
    click('호출 확인');
    expect(await screen.findByRole('alert')).toHaveTextContent('처리하지 않았어요');
    expect(waitingService.updateStatus).not.toHaveBeenCalled();
});

it('호출된 팀을 선택하고 확인한 뒤에만 입장 처리해요', async () => {
    const called = { ...team, id: 7, entryNumber: 3, status: 'CALLED' };
    waitingService.getBoard.mockResolvedValue(board(team, called));
    waitingService.updateStatus.mockResolvedValue({ ...called, status: 'SEATED' });
    open('웨이팅 입장 처리');
    const select = await screen.findByRole('combobox', { name: '입장할 팀' });
    expect(screen.queryByRole('option', { name: /5번/ })).toBeNull();
    fireEvent.change(select, { target: { value: '7' } });
    click('입장 처리');
    expect(waitingService.updateStatus).not.toHaveBeenCalled();
    click('입장 확인');
    expect(await screen.findByText(/3번 · 입장 완료/)).toBeVisible();
    expect(waitingService.updateStatus).toHaveBeenCalledExactlyOnceWith(4, 7, 'SEATED', expect.any(AbortSignal));
});

it('현장 접수 응답을 잃으면 같은 식별자와 인원으로 직접 다시 확인해요', async () => {
    waitingService.getBoard.mockResolvedValue(board());
    waitingService.create.mockRejectedValueOnce(new Error('No response')).mockResolvedValue({ ...team, partySize: 1 });
    open('사업자 웨이팅 접수');
    fireEvent.click(await screen.findByRole('button', { name: '현장 접수' }));
    click('현장 접수 확인');
    expect(await screen.findByRole('alert')).toHaveTextContent('처리 결과를 확인하지 못했어요');
    expect(waitingService.create).toHaveBeenCalledOnce();
    click('같은 접수로 다시 확인');
    click('현장 접수 확인');
    expect(await screen.findByText(/5번 · 1명 접수 내역/)).toBeVisible();
    const body = waitingService.create.mock.calls[0][1];
    expect(body).toEqual({ partySize: 1, clientRequestId: expect.stringMatching(/^[\da-f-]{36}$/) });
    expect(waitingService.create.mock.calls[1][1]).toEqual(body);
});

it('접수 확인 중 중단되면 새 팀을 등록하지 않아요', async () => {
    waitingService.getBoard.mockResolvedValueOnce(board()).mockResolvedValue({ ...board(), waitingPaused: true });
    open('사업자 웨이팅 등록');
    fireEvent.click(await screen.findByRole('button', { name: '현장 접수' }));
    click('현장 접수 확인');
    expect(await screen.findByRole('alert')).toHaveTextContent('처리하지 않았어요');
    expect(waitingService.create).not.toHaveBeenCalled();
});

it.each(['계정', '만료', '닫기'])('명단 재조회 도중 %s 상태가 바뀌면 호출을 멈춰요', async scenario => {
    let resolve;
    waitingService.getBoard.mockResolvedValueOnce(board(team)).mockReturnValue(new Promise(done => { resolve = done; }));
    const { task, unmount } = open('웨이팅 호출');
    fireEvent.click(await screen.findByRole('button', { name: /5번 · 2명 호출/ }));
    click('호출 확인');
    await waitFor(() => expect(waitingService.getBoard).toHaveBeenCalledTimes(2));
    if (scenario === '계정') state.sessionRevision += 1;
    if (scenario === '만료') vi.spyOn(Date, 'now').mockReturnValue(task.expiresAt + 1);
    if (scenario === '닫기') unmount();
    await act(async () => { resolve(board(team)); });
    expect(waitingService.updateStatus).not.toHaveBeenCalled();
});

it('고객 목록과 노쇼 목록을 전환할 때 이전 고객의 방문 내역을 닫아요', async () => {
    const row = { storeId: 4, name: '예시고객', memberId: 9, reservations: 2, completed: 1, noShows: 1, retainedCount: 1 };
    reservationService.getBusinessCustomers.mockResolvedValue({ content: [row] });
    reservationService.getNoShowMembers.mockResolvedValue({ content: [row] });
    reservationService.getBusinessCustomerHistory.mockResolvedValue({ content: [{ id: 9, visitDate: '2026-01-01', status: 'NO_SHOW' }] });
    open('고객 관리');
    fireEvent.click(await screen.findByRole('button', { name: /예•• · 방문 내역/ }));
    expect(await screen.findByText('2026-01-01 · 노쇼')).toBeVisible();
    fireEvent.click(screen.getByRole('radio', { name: '노쇼' }));
    expect(await screen.findByRole('button', { name: /예•• · 방문 내역/ })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('2026-01-01 · 노쇼')).toBeNull();
    expect(reservationService.getBusinessCustomerHistory).toHaveBeenCalledOnce();
    expect(screen.getByRole('link', { name: '노쇼 관리' })).toHaveAttribute('href', '/business?tab=no-show&noShowStore=4');
});

it.each(['고객 관리', '노쇼 관리'])('%s 목록과 선택한 방문 이력에서 이름·연락처·사유를 남기지 않아요', async question => {
    const data = { content: [{ storeId: 4, name: '예시고객', memberId: 9, reservations: 11, completed: 8, noShows: 1,
        retainedCount: 1, latestNoShowDate: '2026-01-01', reason: '개인 사유', email: '비공개' }] };
    reservationService.getBusinessCustomers.mockResolvedValue(data);
    reservationService.getNoShowMembers.mockResolvedValue(data);
    reservationService.getBusinessCustomerHistory.mockResolvedValue({ content: [{ id: 9, visitDate: '2026-01-01',
        visitTime: '10:00:00', status: 'NO_SHOW', code: '비공개' }] });
    const { client } = open(question);
    fireEvent.click(await screen.findByRole('button', { name: /예•• · 방문 내역/ }));
    expect(await screen.findByText('2026-01-01 10:00 · 노쇼')).toBeVisible();
    expect(reservationService.getBusinessCustomerHistory).toHaveBeenCalledWith(4, 9, 'reservations', { page: 0, size: 5 }, expect.any(AbortSignal));
    expect(JSON.stringify(client.getQueryCache().getAll().map(query => query.state.data))).not.toMatch(/예시고객|개인 사유|비공개/);
    if (question === '노쇼 관리') expect(reservationService.getNoShowMembers).toHaveBeenCalledOnce();
    else expect(reservationService.getBusinessCustomers).toHaveBeenCalledOnce();
});
