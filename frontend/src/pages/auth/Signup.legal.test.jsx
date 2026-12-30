import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { lazy, StrictMode, Suspense } from 'react';
import { App as AntApp } from 'antd';
import { Link, MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import Signup from './Signup';
import SocialAgreement from './SocialAgreement';
import SignupLegalLayout from '../../components/layout/SignupLegalLayout';
import useDocumentTitle from '../../hooks/useDocumentTitle';
import { API_ENDPOINTS } from '../../constants';

const fixture = vi.hoisted(() => ({
    message: { error: vi.fn(), success: vi.fn(), warning: vi.fn() }, post: vi.fn(),
    auth: { isLoggedIn: false, sessionRevision: 1, user: null, updateUser: vi.fn(), login: vi.fn(), logout: vi.fn(), setLoggingOut: vi.fn() },
}));
vi.mock('../../api/axios', () => ({ default: { post: fixture.post } }));
vi.mock('../../store/useAuthStore', () => ({ default: Object.assign(() => fixture.auth, { getState: () => fixture.auth }) }));
vi.mock('../../hooks/useMessage', () => ({ default: () => ({ message: fixture.message }) }));
vi.mock('../../hooks', async () => ({
    useMessage: () => ({ message: fixture.message }),
    useEmailVerification: (await import('../../hooks/useEmailVerification')).default,
    useFormErrors: (await import('../../hooks/useFormErrors')).default,
}));

function LegalDocument({ title }) {
    useDocumentTitle(title);
    return <h1>{title}</h1>;
}
function NavigationControls() {
    const navigate = useNavigate();
    return <nav aria-label="시험 이동">
        <button type="button" onClick={() => navigate(-1)}>뒤로</button>
        <button type="button" onClick={() => navigate(1)}>앞으로</button>
        <Link to="/outside">다른 화면으로</Link>
        <Link to="/signup">가입 화면으로</Link>
    </nav>;
}
function pendingSocialMember(id = 13) {
    fixture.auth.isLoggedIn = true;
    fixture.auth.user = { id, termsAgreed: false };
}
function show(path = '/signup') {
    const page = () => <MemoryRouter initialEntries={[path]}><AntApp>
        <NavigationControls />
        <Routes>
            <Route element={<SignupLegalLayout signup={<Signup />} socialAgreement={<SocialAgreement />} />}>
                <Route path="/signup" element={null} />
                <Route path="/signup/social" element={null} />
                <Route path="/terms" element={<LegalDocument title="서비스 이용약관" />} />
                <Route path="/privacy" element={<LegalDocument title="개인정보 처리방침" />} />
            </Route>
            <Route path="/outside" element={<h1>다른 화면</h1>} />
            <Route path="/" element={<h1>홈</h1>} />
            <Route path="/login" element={<h1>로그인 화면</h1>} />
            <Route path="/oauth2/callback" element={<h1>로그인 기기 등록</h1>} />
        </Routes>
    </AntApp></MemoryRouter>;
    const view = render(page());
    return () => view.rerender(page());
}
async function verifyEmail() {
    fireEvent.change(screen.getByPlaceholderText('이메일 주소'), { target: { value: 'signup@example.test' } });
    fireEvent.click(screen.getByRole('button', { name: '코드발송', exact: true }));
    fireEvent.change(await screen.findByPlaceholderText('6자리 인증번호'), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: '확인', exact: true }));
    await screen.findByRole('button', { name: '인증됨', exact: true });
}

beforeEach(() => {
    vi.clearAllMocks();
    fixture.auth.user = null;
    fixture.auth.sessionRevision = 1;
    fixture.auth.isLoggedIn = false;
    fixture.auth.authRestoring = false;
    fixture.auth.isLoggingOut = false;
    localStorage.clear();
    sessionStorage.clear();
    fixture.post.mockImplementation(async path => path === API_ENDPOINTS.AUTH.SIGNUP ? null : {
        expiresAt: new Date(Date.now() + 300_000).toISOString(),
        ...(path === API_ENDPOINTS.EMAIL.VERIFY_CODE ? { verificationTicket: 'a'.repeat(43) } : {}),
    });
});
afterEach(() => { localStorage.clear(); sessionStorage.clear(); vi.restoreAllMocks(); });

it.each(['/signup', '/signup/social'])('%s uses the shared text markers for agreement choices', path => {
    if (path === '/signup/social') pendingSocialMember();
    show(path);
    const required = screen.getAllByText('필수', { exact: true });
    expect(required).toHaveLength(2);
    required.forEach(marker => expect(marker).toHaveAttribute('data-required'));
    const optional = screen.getByText('선택', { exact: true });
    expect(optional).toHaveClass('reserve-field-requirement');
    expect(optional).not.toHaveAttribute('data-required');
});

it.each([
    ['/signup', '서비스 이용약관', '/terms'],
    ['/signup', '개인정보 처리방침', '/privacy'],
    ['/signup/social', '서비스 이용약관', '/terms'],
    ['/signup/social', '개인정보 처리방침', '/privacy'],
])('%s opens %s in the current SPA without submitting or opening a window', (path, title, documentPath) => {
    const popup = vi.spyOn(window, 'open').mockImplementation(() => null);
    if (path === '/signup/social') pendingSocialMember();
    show(path);
    const link = screen.getByRole('link', { name: `${title} 보기`, exact: true });
    expect(link).toHaveAttribute('href', documentPath);
    fireEvent.click(link);
    expect(screen.getByRole('heading', { name: title })).toBeInTheDocument();
    expect(popup).not.toHaveBeenCalled();
    expect(fixture.post).not.toHaveBeenCalled();
});

it.each(['/signup', '/signup/social'])('%s separates optional marketing and opens its terms without submitting', path => {
    if (path === '/signup/social') pendingSocialMember();
    show(path);
    fireEvent.click(screen.getAllByRole('checkbox')[0]);
    fireEvent.click(screen.getAllByRole('checkbox')[3]);
    const link = screen.getByRole('link', { name: /이메일 마케팅 수신.*보기/ });
    expect(link).toHaveAttribute('href', '/privacy#marketing');
    expect(link.closest('label,button')).toBeNull();
    fireEvent.click(link);
    fireEvent.click(screen.getByRole('button', { name: '뒤로' }));
    const boxes = screen.getAllByRole('checkbox');
    expect(boxes[0]).not.toBeChecked();
    expect(boxes[1]).toBeChecked();
    expect(boxes[2]).toBeChecked();
    expect(boxes[3]).not.toBeChecked();
    expect(fixture.post).not.toHaveBeenCalled();
});

it('separates local consent preview and signup when the same route changes mode', async () => {
    show('/signup?consent-preview=1');
    fireEvent.click(await screen.findByRole('button', { name: '만 14세 미만' }));
    fireEvent.click(screen.getByRole('link', { name: '개인정보 처리방침 보기' }));
    expect(screen.getByRole('heading', { name: '개인정보 처리방침' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: '뒤로' }));
    expect(screen.getByRole('link', { name: '서비스 이용약관 보기' })).toBeVisible();
    expect(screen.queryByPlaceholderText('이메일 주소')).toBeNull();
    fireEvent.click(screen.getByRole('link', { name: '가입 화면으로' }));
    expect(screen.getByPlaceholderText('이메일 주소')).toBeVisible();
    fireEvent.change(screen.getByPlaceholderText('이름'), { target: { value: '시연 전환' } });
    fireEvent.click(screen.getByRole('button', { name: '뒤로' }));
    expect(await screen.findByRole('button', { name: '만 14세 미만' })).toBeVisible();
    expect(screen.queryByPlaceholderText('이메일 주소')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '앞으로' }));
    expect(screen.getByPlaceholderText('이름')).toHaveValue('');
    expect(fixture.post).not.toHaveBeenCalled();
});

it.each([
    ['/signup/social', '홈'],
    ['/signup/social?remember=1', '로그인 기기 등록'],
])('does not reopen completed agreements after reading terms from %s', async (path, nextTitle) => {
    pendingSocialMember();
    const refresh = show(path);
    fireEvent.click(screen.getByRole('link', { name: '서비스 이용약관 보기' }));
    fixture.auth.user = { ...fixture.auth.user, termsAgreed: true, marketingAgreed: true };
    refresh();
    expect(screen.getByRole('heading', { name: '서비스 이용약관' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: '뒤로' }));
    expect(await screen.findByRole('heading', { name: nextTitle })).toBeVisible();
    expect(screen.queryByRole('button', { name: '시작하기' })).toBeNull();
    expect(fixture.post).not.toHaveBeenCalled();
    expect(fixture.message.success).not.toHaveBeenCalled();
});

it('uses the recorded date and submitted choices for social consent', async () => {
    pendingSocialMember();
    let resolve;
    fixture.post.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    show('/signup/social');
    expect(screen.getByRole('button', { name: '시작하기' })).toBeDisabled();
    fireEvent.click(screen.getByText('RESERVE 서비스 이용에 모두 동의해요'));
    fireEvent.click(screen.getByRole('button', { name: '시작하기' }));
    expect(fixture.post).toHaveBeenCalledExactlyOnceWith(API_ENDPOINTS.AUTH.AGREE_TERMS,
        { termsAgreed: true, marketingAgreed: true }, { headers: { 'X-Reserve-Member-Id': '13' } });
    expect(screen.getByRole('button', { name: '로그아웃' })).toBeDisabled();
    expect(screen.getAllByRole('checkbox')[3]).toBeDisabled();
    resolve({ marketingAgreed: true, marketingConsentOn: '2026-03-07' });
    expect(await screen.findByRole('heading', { name: '홈' })).toBeInTheDocument();
    expect(fixture.auth.updateUser).toHaveBeenCalledWith({ id: 13, termsAgreed: true, marketingAgreed: true });
    expect(fixture.message.success).toHaveBeenCalledWith('RESERVE · 2026년 3월 7일 이메일 마케팅 수신에 동의했어요.');
});

it('leaves social signup by revoking the session without consenting', async () => {
    pendingSocialMember();
    show('/signup/social');
    fireEvent.click(screen.getByRole('button', { name: '로그아웃' }));
    expect(await screen.findByRole('heading', { name: '로그인 화면' })).toBeInTheDocument();
    expect(fixture.post).toHaveBeenCalledExactlyOnceWith(API_ENDPOINTS.AUTH.LOGOUT, undefined, { timeout: 8000, skipAuthRefresh: true });
    expect(fixture.auth.logout).toHaveBeenCalledTimes(1);
    expect(fixture.auth.updateUser).not.toHaveBeenCalled();
});

it('ignores a previous user’s delayed social logout after another session starts', async () => {
    pendingSocialMember();
    fixture.post.mockImplementationOnce(async () => { fixture.auth.sessionRevision += 1; });
    show('/signup/social');
    fireEvent.click(screen.getByRole('button', { name: '로그아웃' }));
    await waitFor(() => expect(fixture.post).toHaveBeenCalledTimes(1));
    expect(fixture.auth.logout).not.toHaveBeenCalled();
    expect(fixture.auth.updateUser).not.toHaveBeenCalled();
});

it('redirects a direct social agreement visit without a session to login', async () => {
    show('/signup/social');
    expect(await screen.findByRole('heading', { name: '로그인 화면' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '시작하기' })).toBeNull();
    expect(fixture.post).not.toHaveBeenCalled();
});

it('waits for social session restoration and preserves the remember-device callback', async () => {
    fixture.auth.authRestoring = true;
    const refresh = show('/signup/social?remember=1');
    expect(screen.queryByRole('heading', { name: '로그인 화면' })).toBeNull();
    expect(screen.queryByRole('button', { name: '시작하기' })).toBeNull();
    pendingSocialMember();
    fixture.auth.authRestoring = false;
    refresh();
    fixture.post.mockResolvedValueOnce({ marketingAgreed: false });
    fireEvent.click(screen.getAllByRole('checkbox')[1]);
    fireEvent.click(screen.getAllByRole('checkbox')[2]);
    fireEvent.click(screen.getByRole('button', { name: '시작하기' }));
    expect(await screen.findByRole('heading', { name: '로그인 기기 등록' })).toBeInTheDocument();
    expect(fixture.post).toHaveBeenCalledExactlyOnceWith(API_ENDPOINTS.AUTH.AGREE_TERMS,
        { termsAgreed: true, marketingAgreed: false }, { headers: { 'X-Reserve-Member-Id': '13' } });
});

it('does not replace an open legal document when the social session expires', async () => {
    pendingSocialMember();
    const refresh = show('/signup/social');
    fireEvent.click(screen.getByRole('link', { name: '서비스 이용약관 보기' }));
    fixture.auth.user = null;
    fixture.auth.isLoggedIn = false;
    fixture.auth.sessionRevision += 1;
    refresh();
    expect(screen.getByRole('heading', { name: '서비스 이용약관' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '뒤로' }));
    expect(await screen.findByRole('heading', { name: '로그인 화면' })).toBeInTheDocument();
    expect(fixture.post).not.toHaveBeenCalled();
});

it.each([13, 17])('keeps choices and delayed social responses scoped to the old session when switching to %d', async id => {
    pendingSocialMember();
    const refresh = show('/signup/social');
    let finish;
    fixture.post.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    fireEvent.click(screen.getAllByRole('checkbox')[0]);
    fireEvent.click(screen.getByRole('button', { name: '시작하기' }));
    expect(screen.getByRole('button', { name: '시작하기' })).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByRole('button', { name: '로그아웃' })).not.toHaveAttribute('aria-busy');
    fixture.auth.sessionRevision += 1;
    pendingSocialMember(id);
    refresh();
    expect(screen.getAllByRole('checkbox').every(box => !box.checked && !box.disabled)).toBe(true);
    expect(screen.getByRole('button', { name: '시작하기' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '시작하기' })).not.toHaveAttribute('aria-busy');
    await act(async () => finish({ marketingAgreed: true }));
    expect(screen.getByRole('button', { name: '로그아웃' })).toBeEnabled();
    expect(fixture.auth.updateUser).not.toHaveBeenCalled();
    expect(fixture.message.success).not.toHaveBeenCalled();
});

it('keeps resend and verify locked if the email proof expires while signup is pending, then allows retry', async () => {
    show();
    fireEvent.change(screen.getByPlaceholderText('이름'), { target: { value: '가입 점검' } });
    await verifyEmail();
    fireEvent.change(screen.getByPlaceholderText('비밀번호 (8자 이상, 영문+숫자)'), { target: { value: 'Fixture123!' } });
    fireEvent.change(screen.getByPlaceholderText('비밀번호 확인'), { target: { value: 'Fixture123!' } });
    fireEvent.click(screen.getAllByRole('checkbox')[0]);
    let fail;
    fixture.post.mockImplementationOnce(() => new Promise((_, reject) => { fail = reject; }));
    const submit = screen.getByRole('button', { name: '가입 완료' });
    fireEvent.submit(submit.closest('form'));
    await waitFor(() => expect(submit).toHaveAttribute('aria-busy', 'true'));
    const later = Date.now() + 301_000;
    vi.spyOn(Date, 'now').mockReturnValue(later);
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    fireEvent(document, new Event('visibilitychange'));
    const resend = screen.getByRole('button', { name: '재발송' });
    const verify = screen.getByRole('button', { name: '확인' });
    for (const control of [resend, verify]) {
        expect(control).toBeDisabled();
        expect(control).not.toHaveAttribute('aria-busy');
        fireEvent.click(control);
    }
    expect(fixture.post).toHaveBeenCalledTimes(3);
    await act(async () => fail(new Error('인증 시간 만료')));
    expect(resend).toBeEnabled();
    expect(submit).toBeDisabled();
    expect(fixture.auth.login).not.toHaveBeenCalled();
});

it('keeps the in-memory verification proof while a legal route loads for the first time', async () => {
    let finish;
    const documentChunk = new Promise(resolve => { finish = resolve; });
    const SlowPrivacy = lazy(() => documentChunk);
    render(<StrictMode><MemoryRouter initialEntries={['/signup']}><AntApp>
        <NavigationControls />
        <Suspense fallback={<div>공통 화면 준비</div>}>
            <Routes>
                <Route element={<SignupLegalLayout signup={<Signup />} socialAgreement={<SocialAgreement />} />}>
                    <Route path="/signup" element={null} />
                    <Route path="/privacy" element={<SlowPrivacy />} />
                </Route>
                <Route path="/login" element={<h1>로그인 화면</h1>} />
            </Routes>
        </Suspense>
    </AntApp></MemoryRouter></StrictMode>);
    fireEvent.change(screen.getByPlaceholderText('이름'), { target: { value: '가입 점검' } });
    await verifyEmail();
    fireEvent.change(screen.getByPlaceholderText('비밀번호 (8자 이상, 영문+숫자)'), { target: { value: 'Fixture123!' } });
    fireEvent.change(screen.getByPlaceholderText('비밀번호 확인'), { target: { value: 'Fixture123!' } });
    fireEvent.click(screen.getAllByRole('checkbox')[0]);
    fireEvent.click(screen.getByRole('link', { name: '이메일 마케팅 수신 보기' }));
    expect(screen.queryByText('공통 화면 준비')).toBeNull();
    finish({ default: () => <h1>마케팅 안내</h1> });
    await screen.findByRole('heading', { name: '마케팅 안내' });
    fireEvent.click(screen.getByRole('button', { name: '뒤로' }));
    fireEvent.submit(screen.getByRole('button', { name: '가입 완료' }).closest('form'));
    await waitFor(() => expect(fixture.post).toHaveBeenCalledWith(API_ENDPOINTS.AUTH.SIGNUP,
        expect.objectContaining({ verificationTicket: 'a'.repeat(43), termsAgreed: true, marketingAgreed: true })));
    expect(sessionStorage.length).toBe(0);
    expect(JSON.stringify(Object.values(localStorage))).not.toContain('a'.repeat(43));
});

it('keeps signup inputs, email proof and consent through legal-page history visits', async () => {
    show();
    fireEvent.change(screen.getByPlaceholderText('이름'), { target: { value: '가입 점검' } });
    await verifyEmail();
    fireEvent.change(screen.getByPlaceholderText('비밀번호 (8자 이상, 영문+숫자)'), { target: { value: 'Fixture123!' } });
    fireEvent.change(screen.getByPlaceholderText('비밀번호 확인'), { target: { value: 'Fixture123!' } });
    fireEvent.click(screen.getAllByRole('checkbox')[1]);
    fireEvent.click(screen.getAllByRole('checkbox')[3]);
    fireEvent.click(screen.getByRole('link', { name: '개인정보 처리방침 보기', exact: true }));

    expect(screen.getByRole('heading', { name: '개인정보 처리방침' })).toBeInTheDocument();
    const hiddenForm = screen.getByPlaceholderText('이름').closest('[hidden]');
    expect(hiddenForm).toHaveAttribute('inert');
    expect(hiddenForm).toHaveAttribute('aria-hidden', 'true');
    expect(screen.queryByRole('button', { name: '가입 완료', exact: true })).toBeNull();
    expect(document.title).toBe('개인정보 처리방침 | RESERVE');
    expect(localStorage.getItem('reserve_email_verify')).toBeNull();
    expect(JSON.stringify(Object.values(localStorage))).not.toContain('Fixture123!');
    expect(JSON.stringify(Object.values(localStorage))).not.toContain('a'.repeat(43));
    expect(sessionStorage.length).toBe(0);

    fireEvent.click(screen.getByRole('button', { name: '뒤로', exact: true }));
    expect(screen.getByPlaceholderText('이름')).toHaveValue('가입 점검');
    expect(screen.getByPlaceholderText('이메일 주소')).toHaveValue('signup@example.test');
    expect(screen.getByPlaceholderText('비밀번호 (8자 이상, 영문+숫자)')).toHaveValue('Fixture123!');
    expect(screen.getByPlaceholderText('비밀번호 확인')).toHaveValue('Fixture123!');
    expect(screen.getByRole('button', { name: '인증됨', exact: true })).toBeDisabled();
    expect(screen.getAllByRole('checkbox')[1]).toBeChecked();
    expect(screen.getAllByRole('checkbox')[2]).not.toBeChecked();
    expect(screen.getAllByRole('checkbox')[3]).toBeChecked();
    expect(document.title).toBe('회원가입 | RESERVE');

    fireEvent.click(screen.getByRole('button', { name: '앞으로', exact: true }));
    expect(screen.getByRole('heading', { name: '개인정보 처리방침' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '뒤로', exact: true }));
    fireEvent.click(screen.getAllByRole('checkbox')[2]);
    fireEvent.submit(screen.getByRole('button', { name: '가입 완료', exact: true }).closest('form'));
    await waitFor(() => expect(fixture.post).toHaveBeenCalledWith(API_ENDPOINTS.AUTH.SIGNUP, expect.objectContaining({
        name: '가입 점검', email: 'signup@example.test', password: 'Fixture123!',
        passwordConfirm: 'Fixture123!', verificationTicket: 'a'.repeat(43), termsAgreed: true, marketingAgreed: true,
    })));
});

it('keeps social-signup consent when returning from a legal document', () => {
    pendingSocialMember();
    show('/signup/social');
    fireEvent.click(screen.getAllByRole('checkbox')[1]);
    fireEvent.click(screen.getAllByRole('checkbox')[3]);
    fireEvent.click(screen.getByRole('link', { name: '서비스 이용약관 보기', exact: true }));
    fireEvent.click(screen.getByRole('button', { name: '뒤로', exact: true }));
    expect(screen.getAllByRole('checkbox')[1]).toBeChecked();
    expect(screen.getAllByRole('checkbox')[2]).not.toBeChecked();
    expect(screen.getAllByRole('checkbox')[3]).toBeChecked();
    expect(document.title).toBe('서비스 이용 동의 | RESERVE');
});

it.each(['/terms', '/privacy'])('does not mount signup when directly opening %s', path => {
    show(path);
    expect(screen.queryByPlaceholderText('이름')).toBeNull();
    expect(screen.queryByText('RESERVE 서비스 이용 동의')).toBeNull();
    expect(fixture.post).not.toHaveBeenCalled();
});

it('discards signup inputs and proof after leaving the signup/legal route group', async () => {
    show();
    fireEvent.change(screen.getByPlaceholderText('이름'), { target: { value: '떠난 가입 폼' } });
    await verifyEmail();
    fireEvent.click(screen.getAllByRole('checkbox')[0]);
    fireEvent.click(screen.getByRole('link', { name: '서비스 이용약관 보기', exact: true }));
    fireEvent.click(screen.getByRole('link', { name: '다른 화면으로' }));
    expect(screen.getByRole('heading', { name: '다른 화면' })).toBeInTheDocument();
    expect(screen.queryByPlaceholderText('이름')).toBeNull();
    fireEvent.click(screen.getByRole('link', { name: '가입 화면으로' }));
    expect(screen.getByPlaceholderText('이름')).toHaveValue('');
    expect(screen.getByPlaceholderText('이메일 주소')).toHaveValue('');
    expect(screen.getByRole('button', { name: '가입 완료', exact: true })).toBeDisabled();
    expect(screen.queryByRole('button', { name: '인증됨', exact: true })).toBeNull();
    expect(screen.getAllByRole('checkbox').every(checkbox => !checkbox.checked)).toBe(true);
});
