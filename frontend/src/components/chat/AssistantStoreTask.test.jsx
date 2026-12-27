import { useEffect } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { advanceSession, currentSession } from '../../api/sessionScope';
import { useStoreForm } from '../../hooks/useStoreForm';
import storeService from '../../services/storeService';
import { parseAssistantStoreIntent } from '../../utils/assistantStoreIntent';
import { storePreview, takeStoreTransfer } from '../../utils/assistantStoreTransfer';
import { planAssistantTask } from '../../utils/assistantTasks';
import { deleteStoreDraft, readStoreDraft } from '../../utils/storeDraftStorage';
import AssistantStoreTask from './AssistantStoreTask';

const mock = vi.hoisted(() => ({ auth: {}, navigate: vi.fn(), confirm: vi.fn(), route: vi.fn(),
    message: { info: vi.fn(), error: vi.fn() }, set: vi.fn(), values: {} }));
vi.mock('../../api/axios', () => ({ default: {} }));
vi.mock('../../store/useAuthStore', () => ({ default: Object.assign(pick => pick(mock.auth), { getState: () => mock.auth }) }));
vi.mock('../../services/storeService', () => ({ default: {
    getMyStores: vi.fn(), getStoreForEdit: vi.fn(), getClosureReadiness: vi.fn(),
    createStore: vi.fn(), updateStore: vi.fn(), deleteStore: vi.fn(),
} }));
vi.mock('../../services', async () => ({ storeService: (await import('../../services/storeService')).default }));
vi.mock('../../hooks/useMessage', () => ({ default: () => mock }));
vi.mock('../../hooks/useMemberPlan', () => ({ default: () => ({ data: { business: true, pro: true } }) }));
vi.mock('../../hooks/useStoreDraftPreferences', () => ({
    default: () => ({ autoSaveEnabled: false }), getStoreDraftAutoSaveEnabled: () => false, showStoreDraftAutoSaveNotice: vi.fn(),
}));
vi.mock('../../utils/storeRegistrationNavigation', () => ({
    readRegistrationNavigation: vi.fn(), rememberRegistrationNavigation: vi.fn(), clearRegistrationNavigation: vi.fn(),
}));
vi.mock('../../utils/storeDraftStorage', async original => ({
    ...(await original()), readStoreDraft: vi.fn(), saveStoreDraft: vi.fn(), deleteStoreDraft: vi.fn(),
    purgeExpiredStoreDrafts: vi.fn(), fingerprintStoreDraftBase: () => 'original',
}));
vi.mock('../common/FormSelect', () => ({ default: props => <select id={props.id} aria-label={props['aria-label']}
    value={props.value ?? ''} onChange={event => props.onChange(Number(event.target.value) || event.target.value)}>
    <option value="">선택</option>{props.options.map(row => <option key={row.value} value={row.value}>{row.label}</option>)}
</select> }));

const store = { id: 12, publicId: 'abcde123-0000-4000-8000-123456789abc', name: '연습 공방', ownerId: 23, status: 'ACTIVE',
    personalRegistration: false, bookingType: 'SLOT', reservationEnabled: true, openTime: '09:00', closeTime: '20:00',
    breakStartTime: '14:00', breakEndTime: '15:00', closedDays: [5], closedDates: ['2038-04-15'], phone: '비공개 전화번호' };
const other = { ...store, id: 13, publicId: 'abcde123-0000-4000-8000-123456789def', name: '둘째 공방' };
const form = { setFieldsValue: mock.set, getFieldsValue: () => mock.values };
let current;

function StoreFormProbe({ mode }) {
    const location = useLocation();
    useEffect(() => { mock.route(location); }, [location]);
    const { handleValuesChange } = useStoreForm({ mode, form, initialData: mode === 'edit' ? current : null, storeId: mode === 'edit' ? current.id : null });
    return <button onClick={handleValuesChange}>원래 작성 화면</button>;
}
function show(question, task = planAssistantTask(question)?.task) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    const view = render(<QueryClientProvider client={client}><MemoryRouter><Routes>
        <Route path="/" element={<AssistantStoreTask task={task} kind={task?.kind} memberId={23}
            revision={mock.auth.sessionRevision} onNavigate={mock.navigate} />} />
        <Route path="/store/register" element={<StoreFormProbe mode="create" />} />
        <Route path="/store/:id/edit" element={<StoreFormProbe mode="edit" />} />
        <Route path="/my-stores" element={<div>내 가게 목록</div>} />
    </Routes></MemoryRouter></QueryClientProvider>);
    return { ...view, client, task };
}
const preview = async () => fireEvent.click(await screen.findByRole('button', { name: '미리보기' }));
const confirmEdit = async () => fireEvent.click(await screen.findByText('확인하고 수정 화면에 입력'));

beforeEach(() => {
    vi.resetAllMocks();
    current = store;
    mock.values = {};
    mock.set.mockImplementation(values => Object.assign(mock.values, values));
    mock.auth = { isLoggedIn: true, sessionRevision: currentSession().epoch, user: { id: 23, role: 'ADMIN' } };
    storeService.getMyStores.mockResolvedValue([store]);
    storeService.getStoreForEdit.mockResolvedValue(store);
    readStoreDraft.mockResolvedValue(null);
});
afterEach(() => {
    vi.restoreAllMocks();
    expect(storeService.createStore).not.toHaveBeenCalled();
    expect(storeService.updateStore).not.toHaveBeenCalled();
    expect(storeService.deleteStore).not.toHaveBeenCalled();
    expect(deleteStoreDraft).not.toHaveBeenCalled();
    advanceSession();
});

it.each([
    ['영업시간을 오전 9시부터 오후 6시까지로 변경해줘', 'times', ['09:00', '18:00']],
    ['우리 가게 영업 시간 09:30~19:45', 'times', ['09:30', '19:45']],
    ['브레이크타임 오후 2시부터 3시까지', 'breakTimes', ['14:00', '15:00']],
    ['매주 월요일, 수요일 휴무로 설정해줘', 'closedDays', [1, 3]],
    ['임시휴무 2031-04-05 추가해줘', 'closedDates', '2031-04-05'],
    ['우리 가게 이름을 "여름 공방"으로 바꿔줘', 'name', '여름 공방'],
    ['가게 소개를 “주말 수업을 진행해요”로 변경해줘', 'description', '주말 수업을 진행해요'],
])('extracts only a typed store field from %s', (question, field, value) => {
    expect(parseAssistantStoreIntent(question)?.storeDraft).toMatchObject({ field, value });
});

it.each(['영업시간 09:00~18:00으로 바꾸지 말고 결제해줘', '영업시간 오전 13시부터 18시까지', '영업시간 18:00~08:00',
    '임시휴무 2031-02-29 추가', '다른 사람 가게 영업 종료 검토', '영업시간 변경할까?', '가게 소개를 "010-0000-0000"으로 변경해줘',
    '매주 월요일 휴무 그리고 광고 신청', '가게 등록해줘 "이름" 계정도 삭제해줘'])('does not guess a draft for %s', question => {
    expect(parseAssistantStoreIntent(question)).toBeNull();
});

it('keeps unselected days intact and enforces the existing booking and break constraints', () => {
    const review = (field, value, remove = false, options = {}) => storePreview({ ...store, ...options }, { field, value, remove });
    expect(review('closedDays', [2]).values.closedDays).toEqual([2, 5]);
    expect(review('closedDays', [5], true).values.closedDays).toEqual([]);
    expect(review('closedDates', '2039-01-03').values.closedDates.map(date => date.format('YYYY-MM-DD'))).toEqual(['2038-04-15', '2039-01-03']);
    expect(review('closedDates', '2000-06-01').error).toBeTruthy();
    expect(review('breakTimes', null, true).values).toEqual({ breakTimes: null });
    expect(review('breakTimes', ['12:00', '13:00'], false, { bookingType: 'SESSION' }).error).toBeTruthy();
    expect(review('breakTimes', null).error).toBeTruthy();
    expect(review('times', ['09:00', '12:00']).error).toBeTruthy();
});

it('prefills registration once after confirmation without putting form data in route history', async () => {
    show('가게 등록 이름 "오후 공방" 업종 "도예"');
    expect(screen.getByLabelText('가게 이름')).toHaveValue('오후 공방');
    await preview();
    expect(mock.set).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('확인하고 등록 화면에 입력'));
    await waitFor(() => expect(mock.values).toEqual({ name: '오후 공방', category: '도예' }));
    const [route] = mock.route.mock.lastCall;
    expect(mock.navigate).toHaveBeenCalledOnce();
    expect(route.pathname).toBe('/store/register');
    expect(Object.keys(route.state)).toEqual(['assistantStoreEntry']);
    expect(JSON.stringify(route.state)).not.toContain('공방');
    expect(takeStoreTransfer(route.state.assistantStoreEntry, mock.auth, 'create')).toBeUndefined();
});

it('rechecks a selected store, transfers hours and keeps the normal final submit step', async () => {
    const view = show('영업시간 10:00~18:00으로 변경해줘');
    await preview();
    expect(await screen.findByText('현재 · 09:00–20:00')).toBeInTheDocument();
    expect(JSON.stringify(view.client.getQueriesData({}))).not.toContain('비공개');
    expect(mock.set).not.toHaveBeenCalled();
    await confirmEdit();
    await waitFor(() => expect(mock.values._onboardingStep).toBe('operation'));
    expect(mock.values.times.map(value => value.format('HH:mm'))).toEqual(['10:00', '18:00']);
    expect(mock.values.breakTimes.map(value => value.format('HH:mm'))).toEqual(['14:00', '15:00']);
    expect(mock.values._onboardingHistory).toEqual(['selection']);
    expect(mock.values.closedDays).toEqual([5]);
    expect(mock.route.mock.lastCall[0].pathname).toBe('/store/12/edit');
});

it.each(['stored', 'changed', 'owner', 'session', 'typed'])('leaves the original form and any prior %s data alone', async mode => {
    if (mode === 'stored') readStoreDraft.mockResolvedValue({ savedAt: 1, values: { name: '이전 초안' } });
    show('우리 가게 이름을 "여름 공방"으로 바꿔줘');
    await preview();
    await screen.findByText('입력할 내용 · 여름 공방');
    if (mode === 'changed') current = { ...store, name: '수정된 공방' };
    if (mode === 'owner') current = { ...store, ownerId: 999 };
    let finish;
    if (mode === 'typed') readStoreDraft.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    if (mode === 'session') readStoreDraft.mockImplementationOnce(() => { advanceSession(); return null; });
    await confirmEdit();
    await screen.findByText('원래 작성 화면');
    await waitFor(() => expect(readStoreDraft).toHaveBeenCalled());
    if (mode === 'typed') {
        fireEvent.click(screen.getByText('원래 작성 화면'));
        await act(async () => { finish(null); });
    }
    if (mode === 'session') {
        expect(mock.message.info).not.toHaveBeenCalled();
        expect(takeStoreTransfer(mock.route.mock.lastCall[0].state.assistantStoreEntry, mock.auth, 'edit', current)).toBeUndefined();
    } else await waitFor(() => expect(mock.message.info).toHaveBeenCalled());
    if (mode === 'stored') expect(mock.confirm).toHaveBeenCalledOnce();
    expect(mock.values.name).toBe(current.name);
    expect(mock.values._onboardingStep).toBeUndefined();
});

it('protects an already open form and explains why a same-page transfer was skipped', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    const { task } = planAssistantTask('우리 가게 이름을 "여름 공방"으로 바꿔줘');
    render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/store/12/edit']}>
        <StoreFormProbe mode="edit" />
        <AssistantStoreTask task={task} kind={task.kind} memberId={23} revision={mock.auth.sessionRevision} onNavigate={mock.navigate} />
    </MemoryRouter></QueryClientProvider>);
    await waitFor(() => expect(readStoreDraft).toHaveBeenCalledOnce());
    mock.values.name = '계속 작성할 이름';
    fireEvent.click(screen.getByText('원래 작성 화면'));
    await preview();
    await confirmEdit();
    await waitFor(() => expect(mock.message.info).toHaveBeenCalledWith('기존 작성 내용이 있어 채팅의 제안을 입력하지 않았어요.'));
    expect(mock.values.name).toBe('계속 작성할 이름');
    expect(readStoreDraft).toHaveBeenCalledOnce();
    expect(takeStoreTransfer(mock.route.mock.lastCall[0].state.assistantStoreEntry, mock.auth, 'edit', store)).toBeUndefined();
});

it('requires an explicit store when several are available and discards a late preview', async () => {
    storeService.getMyStores.mockResolvedValue([store, other]);
    let release;
    storeService.getStoreForEdit.mockReturnValueOnce(new Promise(resolve => { release = resolve; }));
    show('내 가게 목록');
    const select = await screen.findByLabelText('관리할 가게');
    expect(screen.queryByText('미리보기')).not.toBeInTheDocument();
    fireEvent.change(select, { target: { value: '12' } });
    fireEvent.change(screen.getByLabelText('가게 이름'), { target: { value: '변경 공방' } });
    await preview();
    fireEvent.change(select, { target: { value: '13' } });
    await act(async () => { release(store); });
    expect(screen.queryByText('확인하고 수정 화면에 입력')).not.toBeInTheDocument();
    expect(screen.getByLabelText('가게 이름')).toHaveValue('');
});

it('preserves the existing closure blockers and leaves final confirmation in My Stores', async () => {
    storeService.getClosureReadiness.mockResolvedValue({ canClose: false, unresolvedReservations: 1, activeAdvertisements: 0,
        unresolvedRefunds: 2, openPaymentIssues: 0, unfinishedWebhooks: 0 });
    show('영업 종료 전 조건 확인해줘');
    expect(await screen.findByText('미처리 예약 · 1건')).toBeInTheDocument();
    expect(screen.getByText('미처리 환불 · 2건')).toBeInTheDocument();
    expect(screen.getByText('내 가게에서 영업 종료 검토')).toHaveAttribute('href', '/my-stores');
});

it('rejects forged, expired and non-pilot requests before reading any owned stores', () => {
    show('', { kind: 'stores', expiresAt: Date.now() + 60000 });
    show('', planAssistantTask('내 가게 목록', null, Date.now() - 3600000).task);
    mock.auth.user.role = 'BUSINESS';
    show('영업시간');
    expect(storeService.getMyStores).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled();
});
