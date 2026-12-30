import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { AppearanceSection, NotificationSection, StoreDraftSection } from './AccountPreferences';
import useAuthStore from '../../store/useAuthStore';

const fixture = vi.hoisted(() => ({
    message: { success: vi.fn(), error: vi.fn() },
    memberService: { updateMember: vi.fn(), updateMarketingConsent: vi.fn() },
}));
vi.mock('../../hooks', () => ({ useMessage: () => ({ message: fixture.message }) }));
vi.mock('../../services', () => ({ memberService: fixture.memberService }));

const owner = { id: 7, role: 'BUSINESS', email: 'owner@example.test', emailNotificationEnabled: false, marketingAgreed: false };
const draftKey = 'reserve:store-draft:auto-save:member:7';
const seasonKey = 'reserve-winter-effect-off';

function AccountNotifications() {
    const user = useAuthStore(state => state.user);
    return <NotificationSection user={user} />;
}

beforeEach(() => {
    useAuthStore.getState().login(owner);
    localStorage.removeItem(draftKey);
    localStorage.removeItem(seasonKey);
});

it.each([
    ['예약 알림 메일', 'updateMember', { emailNotificationEnabled: true }, '예약 알림 메일을 켰어요.'],
    ['이메일 마케팅 수신', 'updateMarketingConsent', true, '이메일 마케팅 수신에 동의했어요.'],
])('confirms %s after saving and keeps the last saved value on failure', async (name, method, data, notice) => {
    let finish;
    const save = fixture.memberService[method];
    save.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    render(<AccountNotifications />);
    const toggle = screen.getByRole('switch', { name });
    fireEvent.click(toggle);
    expect(save).toHaveBeenCalledExactlyOnceWith(owner.id, data);
    expect(toggle).not.toBeChecked();
    expect(fixture.message.success).not.toHaveBeenCalled();

    await act(async () => { finish({ ...owner, emailNotificationEnabled: true, marketingAgreed: true }); });
    expect(toggle).toBeChecked();
    expect(fixture.message.success).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ content: notice }));

    save.mockRejectedValueOnce(new Error('저장에 실패했어요.'));
    fireEvent.click(toggle);
    const { key } = fixture.message.success.mock.calls[0][0];
    await waitFor(() => expect(fixture.message.error).toHaveBeenCalledExactlyOnceWith({ key, content: '저장에 실패했어요.' }));
    expect(toggle).toBeChecked();
    expect(fixture.message.success).toHaveBeenCalledTimes(1);
});

it.each([undefined, {}, owner, { ...owner, marketingAgreed: true, id: 13 }, { ...owner, marketingAgreed: true, role: 'USER' }])(
    'does not announce marketing consent without a matching saved value and member',
    async response => {
        fixture.memberService.updateMarketingConsent.mockResolvedValueOnce(response);
        render(<AccountNotifications />);
        const toggle = screen.getByRole('switch', { name: '이메일 마케팅 수신' });
        fireEvent.click(toggle);
        await waitFor(() => expect(fixture.message.error).toHaveBeenCalledOnce());
        expect(toggle).not.toBeChecked();
        expect(fixture.message.success).not.toHaveBeenCalled();
    },
);

it('ignores late opt-in and new clicks while logging out', async () => {
    let finish;
    fixture.memberService.updateMarketingConsent.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    render(<AccountNotifications />);
    const toggle = screen.getByRole('switch', { name: '이메일 마케팅 수신' });
    fireEvent.click(toggle);
    act(() => useAuthStore.getState().setLoggingOut(true));
    await act(async () => finish({ ...owner, marketingAgreed: true }));
    fireEvent.click(toggle);
    expect(fixture.memberService.updateMarketingConsent).toHaveBeenCalledOnce();
    expect(fixture.message.success).not.toHaveBeenCalled();
    expect(toggle).not.toBeChecked();
    expect(useAuthStore.getState().isLoggingOut).toBe(true);
});

it('keeps only the pending preference locked when the screen remounts', async () => {
    let finish;
    const consent = fixture.memberService.updateMarketingConsent;
    consent.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const first = render(<AccountNotifications />);
    const marketing = () => screen.getByRole('switch', { name: '이메일 마케팅 수신' });
    fireEvent.click(marketing());
    first.unmount();
    render(<AccountNotifications />);
    expect(marketing()).toBeDisabled();
    expect(screen.getByRole('switch', { name: '예약 알림 메일' })).toBeEnabled();
    fireEvent.click(marketing());
    expect(consent).toHaveBeenCalledOnce();
    await act(async () => finish({ ...owner, marketingAgreed: true }));
    expect(marketing()).toBeChecked();
    expect(marketing()).toBeEnabled();
    consent.mockResolvedValueOnce(owner);
    fireEvent.click(marketing());
    await waitFor(() => expect(marketing()).not.toBeChecked());
    expect(consent).toHaveBeenLastCalledWith(owner.id, false);
});

it('does not let a previous login unlock or complete a new session’s save', async () => {
    let first, second;
    const consent = fixture.memberService.updateMarketingConsent;
    consent.mockImplementationOnce(() => new Promise(resolve => { first = resolve; }))
        .mockImplementationOnce(() => new Promise(resolve => { second = resolve; }));
    render(<AccountNotifications />);
    const marketing = () => screen.getByRole('switch', { name: '이메일 마케팅 수신' });
    fireEvent.click(marketing());
    act(() => useAuthStore.getState().login(owner));
    expect(marketing()).toBeEnabled();
    fireEvent.click(marketing());
    await act(async () => first({ ...owner, marketingAgreed: true }));
    expect(marketing()).toBeDisabled();
    expect(marketing()).not.toBeChecked();
    expect(fixture.message.success).not.toHaveBeenCalled();
    await act(async () => second({ ...owner, marketingAgreed: true }));
    expect(marketing()).toBeEnabled();
    expect(marketing()).toBeChecked();
    expect(fixture.message.success).toHaveBeenCalledOnce();
});

it('keeps notification choices independent and dates marketing decisions from the saved history', async () => {
    let resolve;
    fixture.memberService.updateMarketingConsent.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    fixture.memberService.updateMember.mockResolvedValueOnce({ ...owner, emailNotificationEnabled: true });
    render(<AccountNotifications />);
    const marketing = screen.getByRole('switch', { name: '이메일 마케팅 수신' });
    const transactional = screen.getByRole('switch', { name: '예약 알림 메일' });
    fireEvent.click(marketing);
    fireEvent.click(marketing);
    expect(fixture.memberService.updateMarketingConsent).toHaveBeenCalledTimes(1);
    fireEvent.click(transactional);
    await waitFor(() => expect(transactional).toBeChecked());
    await act(async () => resolve({ ...owner, marketingAgreed: true, marketingConsentOn: '2026-08-05' }));
    expect(transactional).toBeChecked();
    expect(marketing).toBeChecked();
    expect(fixture.message.success).toHaveBeenLastCalledWith(expect.objectContaining({
        content: 'RESERVE · 2026년 8월 5일 이메일 마케팅 수신에 동의했어요.',
    }));
    fixture.memberService.updateMarketingConsent.mockResolvedValueOnce({ ...owner, marketingConsentOn: '2026-10-31' });
    fireEvent.click(marketing);
    await waitFor(() => expect(marketing).not.toBeChecked());
    expect(fixture.message.success).toHaveBeenLastCalledWith(expect.objectContaining({
        content: 'RESERVE · 2026년 10월 31일 이메일 마케팅 수신 동의를 철회했어요.',
    }));
});

it('acknowledges both browser preferences immediately and replaces the notice for the same switch', () => {
    render(<><AppearanceSection /><StoreDraftSection user={owner} /></>);
    const season = screen.getByRole('switch', { name: '계절 효과' });
    const draft = screen.getByRole('switch', { name: '가게 자동 임시저장' });

    fireEvent.click(season);
    fireEvent.click(draft);
    expect(season).not.toBeChecked();
    expect(draft).not.toBeChecked();
    expect(localStorage.getItem(seasonKey)).toBe('1');
    expect(localStorage.getItem(draftKey)).toBe('false');
    fireEvent.click(season);
    fireEvent.click(draft);
    expect(season).toBeChecked();
    expect(draft).toBeChecked();
    const notices = fixture.message.success.mock.calls.map(([notice]) => notice);
    expect(notices.map(notice => notice.content)).toEqual([
        '계절 효과를 껐어요.', '가게 자동 임시저장을 껐어요.', '계절 효과를 켰어요.', '가게 자동 임시저장을 켰어요.',
    ]);
    expect(notices[0].key).toBe(notices[2].key);
    expect(notices[1].key).toBe(notices[3].key);
    expect(notices[0].key).not.toBe(notices[1].key);
    expect(fixture.memberService.updateMember).not.toHaveBeenCalled();
    expect(fixture.memberService.updateMarketingConsent).not.toHaveBeenCalled();
});

it('디자인 설정은 항목명으로 조작하고 계절 효과의 적용 범위는 남겨요', () => {
    render(<AppearanceSection />);
    for (const name of ['모양', '표면 스타일', '모달 등장 효과']) {
        expect(screen.getByRole('radiogroup', { name })).toBeInTheDocument();
    }
    for (const name of ['글꼴', '포인트 색']) {
        expect(screen.getByRole('combobox', { name })).toBeInTheDocument();
    }
    expect(screen.queryByText(/시스템을 고르면|버튼과 입력창의 모양|앱 전체에 적용|버튼·강조 표시/)).toBeNull();
    expect(screen.getByText('이 브라우저의 홈 화면에 적용돼요')).toBeInTheDocument();
});

it('표면 스타일은 이 브라우저에 저장하고 기본 스타일로 되돌릴 수 있어요', () => {
    render(<AppearanceSection />);
    const standard = screen.getByRole('radio', { name: '기본' });
    const glass = screen.getByRole('radio', { name: '리퀴드 글래스' });
    expect(standard).toBeChecked();
    fireEvent.click(glass);
    expect(glass).toBeChecked();
    expect(document.documentElement.dataset.surface).toBe('glass');
    expect(localStorage.getItem('reserve:surface')).toBe('glass');
    fireEvent.click(standard);
    expect(standard).toBeChecked();
    expect(document.documentElement.dataset.surface).toBe('standard');
    expect(fixture.memberService.updateMember).not.toHaveBeenCalled();
});

it('changes the dialog opening effect immediately and stores it only in the browser', () => {
    render(<AppearanceSection />);
    const fade = screen.getByRole('radio', { name: '서서히' });
    const scale = screen.getByRole('radio', { name: '커지기' });
    expect(fade).toBeChecked();

    fireEvent.click(scale);
    expect(scale).toBeChecked();
    expect(localStorage.getItem('reserve:modalMotion')).toBe('scale');
    expect(document.documentElement.dataset.modalMotion).toBe('scale');

    fireEvent.click(fade);
    expect(fade).toBeChecked();
    expect(document.documentElement.dataset.modalMotion).toBe('fade');
    expect(fixture.memberService.updateMember).not.toHaveBeenCalled();
});

it('does not update another account or confirm an earlier session’s save', async () => {
    let finish;
    fixture.memberService.updateMember.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    render(<AccountNotifications />);
    fireEvent.click(screen.getByRole('switch', { name: '예약 알림 메일' }));
    const other = { ...owner, id: 8, email: 'another@example.test' };
    act(() => useAuthStore.getState().login(other));
    await act(async () => { finish(); });
    expect(useAuthStore.getState().user).toEqual(other);
    expect(fixture.message.success).not.toHaveBeenCalled();
});
