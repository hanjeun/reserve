import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createRef } from 'react';
import { readFileSync } from 'node:fs';
import postcss from 'postcss';
import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import Login from '../../pages/auth/Login';
import MfaFlow from './MfaFlow';
import { performPasskey } from '../../utils/passkey';
import useAuthStore from '../../store/useAuthStore';
import { requestAuthenticationBack, requestAuthenticationHome } from '../../utils/authenticationNavigation';
const fixture = vi.hoisted(() => ({ post: vi.fn(), get: vi.fn(), login: vi.fn(), message: { error: vi.fn(), info: vi.fn(), success: vi.fn() } }));
vi.mock('../../api/axios', () => ({ default: { post: fixture.post, get: fixture.get } }));
vi.mock('../../hooks/useMessage', () => ({ default: () => ({ message: fixture.message }) }));

vi.mock('../../utils/passkey', async importOriginal => ({ ...await importOriginal(), performPasskey: vi.fn() }));
const loginWithAccountBoundary = useAuthStore.getState().login;

describe('추가 인증', () => {
    it('새 인증 수단의 코드 보관부터 새 세션 완료까지 개인 요청을 보류해요', async () => {
        fixture.post.mockImplementation(path => Promise.resolve(path.endsWith('/passkey/options') ? 'options' : path.endsWith('/passkey/confirm') ? { codes: ['synthetic-recovery'] } : null));
        fixture.get.mockResolvedValue({ id: 7 });
        performPasskey.mockResolvedValue('signed-credential');
        useAuthStore.setState({ user: { id: 7 }, isLoggedIn: true, authRestoring: false });
        const done = vi.fn();
        render(<MfaFlow initialView={{ purpose: 'MANAGE', verified: true, enrollmentRequired: true, completionId: 'f'.repeat(64) }}
            settings={{ required: false, credentials: [] }} onDone={done} />);
        fireEvent.click(screen.getByRole('button', { name: '패스키 추가' }));
        await screen.findByText('synthetic-recovery');
        expect(useAuthStore.getState().authRestoring).toBe(true);
        expect(useAuthStore.getState().isLoggedIn).toBe(true);
        expect(fixture.message.success).toHaveBeenCalledExactlyOnceWith('패스키를 등록했어요.');
        fireEvent.click(screen.getByRole('button', { name: '보관했어요' }));
        await waitFor(() => expect(done).toHaveBeenCalledWith({ id: 7 }));
        expect(useAuthStore.getState().authRestoring).toBe(false);
    });
    it('등록 응답이 끊긴 인증 앱은 확인된 서버 등록 상태로 복귀하고 새 코드를 만들지 않아요', async () => {
        const view = { purpose: 'LOGIN', enrollmentRequired: true, completionId: 'f'.repeat(64) };
        fixture.post.mockImplementation(path => {
            if (path.endsWith('/totp/setup')) return Promise.resolve({ secret: 'SYNTHETIC', uri: 'otpauth://totp/fixture?secret=SYNTHETIC' });
            if (path.endsWith('/totp/confirm')) return Promise.reject(new Error('등록 응답이 끊겼어요.'));
            if (path.endsWith('/status')) return Promise.resolve({ ...view, verified: true, enrollmentRequired: false });
            return Promise.resolve(null);
        });
        fixture.get.mockResolvedValue({ id: 7 });
        const done = vi.fn();
        render(<MfaFlow initialView={view} onDone={done} />);
        fireEvent.click(screen.getByRole('button', { name: '인증 앱 연결' }));
        fireEvent.change(await screen.findByLabelText('인증 앱 코드'), { target: { value: '123456' } });
        fireEvent.click(screen.getByRole('button', { name: '등록', exact: true }));
        await waitFor(() => expect(done).toHaveBeenCalledWith({ id: 7 }));
        expect(fixture.message.info).toHaveBeenCalledWith(expect.stringContaining('복구코드는 다시 표시할 수 없으니'));
        expect(fixture.post.mock.calls.filter(([path]) => path.endsWith('/totp/confirm'))).toHaveLength(1);
        expect(fixture.post.mock.calls.some(([path]) => path.endsWith('/recovery'))).toBe(false);
    });
    it('기존 계정에 패스키를 추가한 직후에도 새 로그인 세션을 마쳐요', async () => {
        fixture.post.mockImplementation(path => Promise.resolve(path.endsWith('/passkey/options') ? 'options' : path.endsWith('/passkey/confirm') ? { codes: [] } : null));
        fixture.get.mockResolvedValue({ id: 7 });
        performPasskey.mockResolvedValue('signed-credential');
        const done = vi.fn();
        render(<MfaFlow initialView={{ purpose: 'MANAGE', verified: true, completionId: 'f'.repeat(64) }}
            settings={{ required: true, credentials: [] }} onDone={done} />);
        fireEvent.click(screen.getByRole('button', { name: '패스키 추가' }));
        await waitFor(() => expect(done).toHaveBeenCalledWith({ id: 7 }));
        expect(fixture.post.mock.calls.map(([path]) => path)).toEqual([
            '/api/auth/mfa/passkey/options', '/api/auth/mfa/passkey/confirm', '/api/auth/mfa/finish',
        ]);
    });
    it('복구코드를 재발급한 뒤에는 관리 요청을 닫고 이미 교체한 세션으로만 복귀해요', async () => {
        fixture.post.mockImplementation(path => Promise.resolve(path.endsWith('/recovery') ? { codes: ['synthetic-recovery'] } : null));
        fixture.get.mockRejectedValueOnce(new Error('회원 조회가 끊겼어요.')).mockResolvedValueOnce({ id: 7 });
        const done = vi.fn();
        render(<MfaFlow initialView={{ purpose: 'MANAGE', verified: true, completionId: 'f'.repeat(64) }}
            settings={{ required: true, credentials: [{ id: 'totp', kind: 'TOTP' }] }} onDone={done} />);
        fireEvent.click(screen.getByRole('button', { name: '복구코드 재발급' }));
        await screen.findByText('synthetic-recovery');
        fireEvent.click(screen.getByRole('button', { name: '보관했어요' }));
        await waitFor(() => expect(fixture.message.error).toHaveBeenCalledWith('회원 조회가 끊겼어요.'));
        const resume = screen.getByRole('button', { name: '보관했어요' });
        await waitFor(() => expect(resume).toBeEnabled());
        fireEvent.click(resume);
        await waitFor(() => expect(done).toHaveBeenCalledWith({ id: 7 }));
        expect(fixture.post.mock.calls.map(([path]) => path)).toEqual(['/api/auth/mfa/recovery', '/api/auth/mfa/cancel']);
        expect(fixture.get).toHaveBeenCalledTimes(2);
    });
    it('코드 확인 응답만 끊기면 같은 요청의 확인 상태를 읽고 코드 재소비 없이 완료해요', async () => {
        const view = { purpose: 'RISK_LOGIN', emailAvailable: true, completionId: 'd'.repeat(64) };
        fixture.post.mockImplementation(path => {
            if (path.endsWith('/verify')) return Promise.reject(new Error('확인 응답이 끊겼어요.'));
            if (path.endsWith('/status')) return Promise.resolve({ ...view, verified: true });
            return Promise.resolve(path.endsWith('/finish') ? { browserRegistration: 'AVAILABLE' } : null);
        });
        fixture.get.mockResolvedValue({ id: 7 });
        const done = vi.fn();
        render(<MfaFlow page initialView={view} onDone={done} />);
        fireEvent.click(screen.getByRole('button', { name: '이메일 코드로 확인' }));
        fireEvent.click(screen.getByRole('button', { name: '코드발송' }));
        await screen.findByRole('button', { name: '재발송' });
        fireEvent.change(screen.getByLabelText('이메일 인증 코드'), { target: { value: '123456' } });
        fireEvent.click(screen.getByRole('button', { name: '확인', exact: true }));
        await screen.findByRole('heading', { name: '자주 사용하는 기기로 등록하시겠어요?' });
        expect(fixture.login).toHaveBeenCalledExactlyOnceWith({ id: 7 }, { browserRegistrationReference: view.completionId });
        expect(done).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', { name: '괜찮아요' }));
        await waitFor(() => expect(done).toHaveBeenCalledWith({ id: 7 }));
        expect(fixture.post.mock.calls.filter(([path]) => path.endsWith('/verify'))).toHaveLength(1);
        expect(fixture.post).toHaveBeenCalledWith('/api/auth/mfa/finish', { completionId: view.completionId, offerBrowserRegistration: true }, expect.anything());
        expect(fixture.message.error).not.toHaveBeenCalled();
    });
    it('새 환경의 패스키 확인 뒤 로그인하고 등록을 선택할 때만 기기 기억을 요청해요', async () => {
        const view = { purpose: 'RISK_LOGIN', passkeyAvailable: true, completionId: 'd'.repeat(64) };
        fixture.post.mockImplementation(path => Promise.resolve(path.endsWith('/verify') ? { ...view, verified: true }
            : path.endsWith('/finish') ? { browserRegistration: 'AVAILABLE' } : 'options'));
        fixture.get.mockResolvedValue({ id: 7 });
        performPasskey.mockResolvedValue('signed-credential');
        const done = vi.fn();
        render(<MfaFlow page initialView={view} onDone={done} />);
        fireEvent.click(screen.getByRole('button', { name: '패스키로 확인' }));
        const resume = await screen.findByRole('button', { name: '등록', exact: true });
        await waitFor(() => expect(resume).toBeEnabled());
        expect(done).not.toHaveBeenCalled();
        expect(fixture.login).toHaveBeenCalledExactlyOnceWith({ id: 7 }, { browserRegistrationReference: view.completionId });
        expect(fixture.post).not.toHaveBeenCalledWith('/api/member/mfa/remember-browser', expect.anything(), expect.anything());
        fireEvent.click(resume);
        await waitFor(() => expect(done).toHaveBeenCalledWith({ id: 7 }, { deviceRegistration: true }));
        expect(fixture.post).toHaveBeenCalledWith('/api/auth/mfa/finish', { completionId: view.completionId, offerBrowserRegistration: true }, expect.anything());
        expect(fixture.post).toHaveBeenCalledWith('/api/member/mfa/remember-browser', { completionId: view.completionId }, expect.anything());
        expect(performPasskey).toHaveBeenCalledTimes(1);
    });
    it('코드 확인 뒤 마무리만 실패하면 코드를 다시 쓰지 않고 로그인을 이어가요', async () => {
        const view = { purpose: 'RISK_LOGIN', emailAvailable: true, completionId: 'a'.repeat(64) };
        let finishes = 0;
        fixture.post.mockImplementation(path => {
            if (path.endsWith('/verify')) return Promise.resolve({ ...view, verified: true });
            if (path.endsWith('/finish') && finishes++ === 0) return Promise.reject(new Error('마무리 연결이 끊겼어요.'));
            if (path.endsWith('/completion')) return Promise.reject(new Error('아직 발급되지 않았어요.'));
            return Promise.resolve(null);
        });
        fixture.get.mockResolvedValue({ id: 7 });
        const done = vi.fn();
        render(<MfaFlow page initialView={view} onDone={done} />);
        fireEvent.click(screen.getByRole('button', { name: '이메일 코드로 확인' }));
        fireEvent.click(screen.getByRole('button', { name: '코드발송' }));
        await screen.findByRole('button', { name: '재발송' });
        fireEvent.change(screen.getByLabelText('이메일 인증 코드'), { target: { value: '123456' } });
        fireEvent.click(screen.getByRole('button', { name: '확인', exact: true }));
        const resume = await screen.findByRole('button', { name: '로그인 계속하기' });
        await waitFor(() => expect(fixture.message.error).toHaveBeenCalledWith('마무리 연결이 끊겼어요.'));
        await waitFor(() => expect(resume).toBeEnabled());
        fireEvent.click(resume);
        await waitFor(() => expect(done).toHaveBeenCalledWith({ id: 7 }));
        expect(fixture.post.mock.calls.filter(([path]) => path.endsWith('/verify'))).toHaveLength(1);
        expect(fixture.post.mock.calls.filter(([path]) => path.endsWith('/finish'))).toHaveLength(2);
    });
    it('확인 완료 상태를 복원하면 이메일이나 패스키를 다시 요구하지 않아요', async () => {
        const view = { purpose: 'RISK_LOGIN', verified: true, emailAvailable: true, passkeyAvailable: true, completionId: 'a'.repeat(64) };
        fixture.post.mockImplementation(path => Promise.resolve(path.endsWith('/status') ? view : { browserRegistration: 'AVAILABLE' }));
        fixture.get.mockResolvedValue({ id: 7 });
        render(<MfaFlow page />);
        await screen.findByRole('button', { name: '괜찮아요' });
        expect(screen.queryByLabelText('이메일 인증 코드')).toBeNull();
        expect(performPasskey).not.toHaveBeenCalled();
        expect(fixture.login).toHaveBeenCalledExactlyOnceWith({ id: 7 }, { browserRegistrationReference: view.completionId });
    });
    it('발급 뒤 회원 조회 실패는 같은 화면에서 조회만 재시도해요', async () => {
        fixture.post.mockResolvedValue(null);
        fixture.get.mockRejectedValueOnce(new Error('조회 연결이 끊겼어요.')).mockResolvedValueOnce({ id: 7 });
        const done = vi.fn();
        render(<MfaFlow page initialView={{ purpose: 'RISK_LOGIN', verified: true, completionId: 'a'.repeat(64) }} onDone={done} />);
        await waitFor(() => expect(fixture.message.error).toHaveBeenCalled());
        const resume = screen.getByRole('button', { name: '로그인 계속하기' });
        await waitFor(() => expect(resume).toBeEnabled());
        fireEvent.click(resume);
        await waitFor(() => expect(done).toHaveBeenCalledWith({ id: 7 }));
        expect(fixture.post).toHaveBeenCalledTimes(1);
    });
    it('민감 변경의 확인은 기존 로그인 완료 API를 호출하지 않고 원래 작업에 돌려줘요', async () => {
        const verified = { purpose: 'MANAGE', verified: true, completionId: 'a'.repeat(64), totpAvailable: true };
        fixture.post.mockResolvedValue(verified);
        const verifiedAction = vi.fn();
        render(<MfaFlow initialView={{ ...verified, verified: false }} onVerified={verifiedAction} />);
        fireEvent.change(screen.getByLabelText('인증 앱 코드'), { target: { value: '123456' } });
        fireEvent.click(screen.getByRole('button', { name: '확인', exact: true }));
        await waitFor(() => expect(verifiedAction).toHaveBeenCalledWith({ ...verified, rememberBrowser: false }));
        expect(fixture.post.mock.calls.some(([path]) => path.endsWith('/finish'))).toBe(false);
        expect(fixture.login).not.toHaveBeenCalled();
    });
    it('관리자 코드 입력에서 이전과 확인을 한 줄에 두고 이전을 누르면 진행 중인 확인을 닫아요', async () => {
        fixture.post.mockResolvedValue(null);
        const cancel = vi.fn();
        render(<MfaFlow adminProtection initialView={{ purpose: 'MANAGE', preferredFactor: 'TOTP', totpAvailable: true, passkeyAvailable: true }} onCancel={cancel} />);

        const previous = screen.getByRole('button', { name: '이전' });
        const confirm = screen.getByRole('button', { name: '확인', exact: true });
        expect(previous.parentElement).toHaveClass('reserve-login-actions');
        expect(confirm.parentElement).toBe(previous.parentElement);
        expect(screen.getByRole('button', { name: '패스키 사용' })).toBeEnabled();

        fireEvent.click(previous);
        await waitFor(() => expect(cancel).toHaveBeenCalledTimes(1));
        expect(fixture.post).toHaveBeenCalledExactlyOnceWith('/api/auth/mfa/cancel', undefined, { skipAuthRefresh: true });
    });
    it.each(['home', 'leave'])('로그인으로 화면이 다시 만들어져도 선택을 이어주고 이탈 시 자동 등록하지 않아요 (%s)', async exit => {
        const view = { purpose: 'RISK_LOGIN', verified: true, rememberedBrowser: true, completionId: 'b'.repeat(64) };
        fixture.post.mockResolvedValue({ browserRegistration: 'AVAILABLE' });
        fixture.get.mockResolvedValue({ id: 7 });
        const done = vi.fn(), authenticated = vi.fn();
        const initialRevision = useAuthStore.getState().sessionRevision;
        function AccountBoundary() {
            const revision = useAuthStore(state => state.sessionRevision);
            return <MfaFlow key={revision} page initialView={revision === initialRevision ? view : undefined}
                onDone={done} onAuthenticated={authenticated} />;
        }
        const screenView = render(<AccountBoundary />);
        await screen.findByRole('button', { name: '괜찮아요' });
        expect(authenticated).toHaveBeenCalledTimes(1);
        expect(useAuthStore.getState().sessionRevision).not.toBe(initialRevision);
        expect(useAuthStore.getState().isLoggedIn).toBe(true);
        expect(fixture.login).toHaveBeenCalledExactlyOnceWith({ id: 7 }, { browserRegistrationReference: view.completionId });
        if (exit === 'home') {
            act(() => expect(requestAuthenticationHome()).toBe(true));
            expect(done).toHaveBeenCalledExactlyOnceWith({ id: 7 }, { home: true });
        } else screenView.unmount();
        expect(fixture.post).toHaveBeenCalledExactlyOnceWith('/api/auth/mfa/finish',
            { completionId: view.completionId, offerBrowserRegistration: true }, expect.anything());
    });
    it('기기 등록 결과를 모를 때도 이미 완료된 로그인은 그대로 이어갈 수 있어요', async () => {
        const view = { purpose: 'RISK_LOGIN', verified: true, completionId: 'a'.repeat(64) };
        fixture.post.mockResolvedValueOnce({ browserRegistration: 'AVAILABLE' }).mockRejectedValueOnce(new Error('응답 유실'));
        fixture.get.mockResolvedValue({ id: 7 });
        const done = vi.fn();
        render(<MfaFlow page initialView={view} onDone={done} />);
        const register = await screen.findByRole('button', { name: '등록', exact: true });
        expect(register.parentElement).toHaveClass('reserve-login-actions');
        expect(register.parentElement).toContainElement(screen.getByRole('button', { name: '괜찮아요' }));
        expect(register.previousElementSibling).toBe(screen.getByRole('button', { name: '괜찮아요' }));
        fireEvent.click(register);
        await waitFor(() => expect(fixture.message.error).toHaveBeenCalledWith(expect.stringContaining('로그인했어요.')));
        expect(fixture.message.success).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', { name: '괜찮아요' }));
        expect(done).toHaveBeenCalledExactlyOnceWith({ id: 7 });
        expect(fixture.login).toHaveBeenCalledTimes(1);
    });
    it('메일 전송 실패를 발송 성공으로 표시하지 않고 다시 요청할 수 있어요', async () => {
        fixture.post.mockRejectedValueOnce(new Error('인증 메일을 보내지 못했어요.'));
        render(<MfaFlow initialView={{ purpose: 'RISK_LOGIN', emailAvailable: true }} />);
        fireEvent.click(screen.getByRole('button', { name: '코드발송' }));
        await waitFor(() => expect(fixture.message.error).toHaveBeenCalledWith('인증 메일을 보내지 못했어요.'));
        expect(screen.queryByText('인증 코드를 보냈어요. 계정 이메일에서 확인해주세요.')).toBeNull();
        expect(screen.getByRole('button', { name: '코드발송' })).toBeEnabled();
    });
    it('일시적인 인증 조회 실패는 가운데에서 재시도하고 화면에서 안내해요', async () => {
        fixture.post.mockRejectedValueOnce(Object.assign(new Error('잠시 후 다시 시도해주세요.'), { status: 503 }))
            .mockResolvedValueOnce({ purpose: 'LOGIN', totpAvailable: true });
        render(<MfaFlow page />);
        const retry = await screen.findByRole('button', { name: '인증 정보 다시 불러오기' });
        expect(retry.closest('.ant-flex-justify-center')).not.toBeNull();
        expect(screen.getByRole('status')).toHaveTextContent('잠시 후 다시 시도해주세요.');
        expect(fixture.message.error).not.toHaveBeenCalled();
        fireEvent.click(retry);
        expect(await screen.findByRole('button', { name: '인증 앱 코드로 확인' })).toBeInTheDocument();
        expect(fixture.post).toHaveBeenCalledTimes(2);
    });
    it('환경이 바뀌었거나 요청이 만료되면 같은 인증 정보를 재조회하지 않아요', async () => {
        fixture.post.mockRejectedValue(Object.assign(new Error('접속 환경 확인이 필요해요.'), { status: 401 }));
        const restart = vi.fn();
        render(<MfaFlow page onCancel={restart} />);
        const next = await screen.findByRole('button', { name: '로그인 다시 시작' });
        expect(next.closest('.ant-flex-justify-center')).not.toBeNull();
        expect(next.parentElement).toHaveClass('reserve-login-actions');
        expect(next).toHaveClass('reserve-btn--primary');
        expect(next).toHaveStyle({ width: '100%', justifyContent: 'center' });
        expect(screen.queryByRole('button', { name: '인증 정보 다시 불러오기' })).toBeNull();
        fireEvent.click(next);
        expect(restart).toHaveBeenCalledTimes(1);
        expect(fixture.post).toHaveBeenCalledTimes(1);
    });

    it('전달받은 인증 실패는 메시지 한 번으로 표시하고 폼에 누적하지 않아요', () => {
        const initialView = { purpose: 'LOGIN', totpAvailable: true, initialError: '다른 인증 수단으로 확인해주세요.' };
        const page = render(<MfaFlow initialView={initialView} />);
        page.rerender(<MfaFlow initialView={{ ...initialView }} />);
        expect(fixture.message.error).toHaveBeenCalledExactlyOnceWith(initialView.initialError);
        expect(screen.queryByRole('alert')).toBeNull();
    });
    it('폐기된 인증 요청의 늦은 실패는 메시지로 다시 표시하지 않아요', async () => {
        fixture.post.mockRejectedValue(Object.assign(new Error('이전 인증 요청'), { isStaleSession: true }));
        render(<MfaFlow initialView={{ purpose: 'MANAGE', verified: true }} settings={{ required: true, credentials: [] }} />);
        fireEvent.click(screen.getByRole('button', { name: '패스키 추가' }));
        await waitFor(() => expect(fixture.post).toHaveBeenCalledTimes(1));
        await act(async () => {});
        expect(fixture.message.error).not.toHaveBeenCalled();
        expect(fixture.message.info).not.toHaveBeenCalled();
    });

    it('새 환경의 이메일 확인은 기존 발송 필드를 쓰고 인증 수단 등록을 열지 않아요', async () => {
        const view = { purpose: 'RISK_LOGIN', emailAvailable: true, completionId: 'c'.repeat(64) };
        fixture.post.mockImplementation(path => Promise.resolve(path.endsWith('/verify') ? { ...view, verified: true }
            : path.endsWith('/finish') ? { browserRegistration: 'AVAILABLE' } : null));
        fixture.get.mockResolvedValue({ id: 7, role: 'USER' });
        const done = vi.fn();
        render(<MfaFlow page initialView={view} onDone={done} />);
        expect(screen.getByRole('heading', { name: '접속 환경 확인' })).toBeInTheDocument();
        expect(screen.getByText('계정 보호를 위해 접속 환경을 다시 확인해요. 본인 확인을 마치면 계속할 수 있어요.')).toBeInTheDocument();
        const choice = within(screen.getByRole('group', { name: '인증 수단' }));
        expect(choice.getAllByRole('button')).toHaveLength(1);
        fireEvent.click(choice.getByRole('button', { name: '이메일 코드로 확인' }));
        expect(screen.getByText('코드발송을 누르면 계정 이메일로 인증 코드를 보내요.')).toBeInTheDocument();
        expect(fixture.post).not.toHaveBeenCalled();
        expect(screen.queryByRole('button', { name: '패스키 추가' })).toBeNull();
        expect(screen.queryByRole('button', { name: '복구코드로 확인' })).toBeNull();
        const previous = screen.getByRole('button', { name: '이전' });
        const confirm = screen.getByRole('button', { name: '확인', exact: true });
        expect(previous.parentElement).toHaveClass('reserve-login-actions');
        expect(previous.parentElement).toContainElement(confirm);
        expect(confirm).toBeDisabled();
        fireEvent.click(screen.getByRole('button', { name: '코드발송' }));
        await screen.findByRole('button', { name: '재발송' });
        expect(screen.getByText('인증 코드를 보냈어요. 계정 이메일에서 확인해주세요.')).toBeInTheDocument();
        fireEvent.change(screen.getByLabelText('이메일 인증 코드'), { target: { value: '123456' } });
        fireEvent.click(screen.getByRole('button', { name: '확인', exact: true }));
        const skip = await screen.findByRole('button', { name: '괜찮아요' });
        expect(done).not.toHaveBeenCalled();
        fireEvent.click(skip);
        await waitFor(() => expect(done).toHaveBeenCalledWith({ id: 7, role: 'USER' }));
        expect(fixture.post).toHaveBeenCalledWith('/api/auth/mfa/email/send', undefined, expect.anything());
        expect(fixture.post).toHaveBeenCalledWith('/api/auth/mfa/verify', { kind: 'EMAIL', proof: '123456' }, expect.anything());
    });

    it('발송과 코드 확인 중 실행한 버튼만 로딩하고 다른 요청은 잠가요', async () => {
        let sent, rejected;
        fixture.post.mockReturnValueOnce(new Promise(resolve => { sent = resolve; }))
            .mockReturnValueOnce(new Promise((_, reject) => { rejected = reject; }));
        const view = { purpose: 'RISK_LOGIN', emailAvailable: true, expiresAt: new Date(Date.now() + 180000).toISOString() };
        render(<MfaFlow page initialView={view} />);
        fireEvent.click(screen.getByRole('button', { name: '이메일 코드로 확인' }));
        const send = screen.getByRole('button', { name: '코드발송' });
        const confirm = screen.getByRole('button', { name: '확인' });
        fireEvent.click(send);
        fireEvent.click(send);
        expect(fixture.post).toHaveBeenCalledTimes(1);
        expect(send).toHaveAttribute('aria-busy', 'true');
        expect(confirm).not.toHaveAttribute('aria-busy');
        expect(confirm).toBeDisabled();
        expect(fixture.message.success).not.toHaveBeenCalled();
        await act(async () => sent(null));
        expect(fixture.message.success).toHaveBeenCalledExactlyOnceWith('인증 코드를 발송했어요.');
        expect(await screen.findByText(/남은 시간 .*초 후 재발송/)).toBeInTheDocument();
        const resend = screen.getByRole('button', { name: '재발송' });
        expect(resend).toBeDisabled();
        fireEvent.change(screen.getByLabelText('이메일 인증 코드'), { target: { value: '123456' } });
        fireEvent.click(confirm);
        await waitFor(() => expect(confirm).toHaveAttribute('aria-busy', 'true'));
        expect(resend).not.toHaveAttribute('aria-busy');
        expect(resend).toBeDisabled();
        await act(async () => rejected(Object.assign(new Error('인증 정보 오류'), { status: 400 })));
        expect(await screen.findByRole('button', { name: '이메일 코드로 확인' })).toBeEnabled();
    });

    it('비밀번호 로그인 뒤 첫 발송과 재발송, 확인 중 실행한 버튼에만 스피너가 보여요', async () => {
        let sent, resent, rejectCode;
        const now = Date.now();
        fixture.get.mockResolvedValue({});
        fixture.post.mockResolvedValueOnce({ mfaRequired: true, purpose: 'RISK_LOGIN', emailAvailable: true,
            expiresAt: new Date(now + 180_000).toISOString() })
            .mockReturnValueOnce(new Promise(resolve => { sent = resolve; }))
            .mockReturnValueOnce(new Promise(resolve => { resent = resolve; }))
            .mockReturnValueOnce(new Promise((_, reject) => { rejectCode = reject; }));
        render(<QueryClientProvider client={new QueryClient()}>
            <MemoryRouter initialEntries={['/login']}><Login /></MemoryRouter>
        </QueryClientProvider>);
        fireEvent.change(screen.getByPlaceholderText('이메일 주소'), { target: { value: 'fixture@example.test' } });
        fireEvent.change(screen.getByPlaceholderText('비밀번호'), { target: { value: 'fixture-password' } });
        fireEvent.click(screen.getByRole('button', { name: '로그인', exact: true }));
        fireEvent.click(await screen.findByRole('button', { name: '이메일 코드로 확인' }));
        const send = screen.getByRole('button', { name: '코드발송' });
        const back = screen.getByRole('button', { name: '이전' });
        const confirm = screen.getByRole('button', { name: '확인' });
        const code = screen.getByLabelText('이메일 인증 코드');
        const spinner = '.reserve-btn__center-spinner';
        fireEvent.change(code, { target: { value: '123456' } });
        fireEvent.click(send);
        expect(screen.getByText('코드발송을 누르면 계정 이메일로 인증 코드를 보내요.')).toBeVisible();
        expect(send.querySelector(spinner)).toBeInTheDocument();
        expect(send).toHaveAttribute('aria-busy', 'true');
        for (const action of [back, confirm]) {
            expect(action).toBeDisabled();
            expect(action).not.toHaveAttribute('aria-busy');
            expect(action.querySelector(spinner)).toBeNull();
        }
        // 자동 입력으로 제출한 이전 코드가 발송 응답 직후에 검증되지 않아야 해요.
        await act(async () => {
            fireEvent.submit(code.form);
            sent(null);
        });
        const resend = await screen.findByRole('button', { name: '재발송' });
        expect(code).toHaveValue('');
        expect(confirm).toBeEnabled();
        expect(fixture.post).toHaveBeenCalledTimes(2);
        const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 65_000);
        try {
            fireEvent(document, new Event('visibilitychange'));
            await waitFor(() => expect(resend).toBeEnabled());
            fireEvent.change(code, { target: { value: '123456' } });
            fireEvent.click(resend);
            fireEvent.click(confirm);
            expect(resend.querySelector(spinner)).toBeInTheDocument();
            expect(confirm.querySelector(spinner)).toBeNull();
            expect(confirm).toBeDisabled();
            expect(fixture.post).toHaveBeenCalledTimes(3);
            expect(fixture.post).toHaveBeenLastCalledWith('/api/auth/mfa/email/send', undefined, expect.anything());
            await act(async () => {
                fireEvent.submit(code.form);
                resent(null);
            });
            expect(fixture.post).toHaveBeenCalledTimes(3);
            expect(code).toHaveValue('');
            expect(confirm).toBeEnabled();
            fireEvent.change(code, { target: { value: '654321' } });
            fireEvent.click(confirm);
            await waitFor(() => expect(confirm.querySelector(spinner)).toBeInTheDocument());
            expect(resend.querySelector(spinner)).toBeNull();
            expect(resend).toBeDisabled();
            expect(fixture.post).toHaveBeenLastCalledWith('/api/auth/mfa/verify', { kind: 'EMAIL', proof: '654321' }, expect.anything());
            await act(async () => rejectCode(Object.assign(new Error('인증 정보 오류'), { status: 400 })));
            expect(await screen.findByRole('button', { name: '이메일 코드로 확인' })).toBeEnabled();
        } finally { clock.mockRestore(); }
    });

    it('UTC 기준의 원래 인증 기한을 유지하고 화면 복귀 후 만료되면 다시 로그인해요', async () => {
        const now = Date.now();
        const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
        const resume = time => {
            clock.mockReturnValue(time);
            act(() => document.dispatchEvent(new Event('visibilitychange')));
        };
        try {
            fixture.post.mockResolvedValue(null);
            const view = { purpose: 'RISK_LOGIN', emailAvailable: true, expiresAt: new Date(now + 120000).toISOString().slice(0, -1) };
            const restart = vi.fn();
            render(<MfaFlow page initialView={view} onCancel={restart} />);
            fireEvent.click(screen.getByRole('button', { name: '이메일 코드로 확인' }));
            fireEvent.click(screen.getByRole('button', { name: '코드발송' }));
            expect(await screen.findByText('남은 시간 02:00 · 60초 후 재발송')).toBeInTheDocument();
            fireEvent.change(screen.getByLabelText('이메일 인증 코드'), { target: { value: '123456' } });
            resume(now + 61000);
            expect(await screen.findByText('남은 시간 00:59')).toBeInTheDocument();
            fireEvent.click(screen.getByRole('button', { name: '재발송' }));
            await waitFor(() => expect(screen.getByLabelText('이메일 인증 코드')).toHaveValue(''));
            expect(screen.getByText('남은 시간 00:59')).toBeInTheDocument();
            resume(now + 120000);
            fireEvent.click(await screen.findByRole('button', { name: '로그인 다시 시작' }));
            expect(restart).toHaveBeenCalledTimes(1);
            expect(fixture.post).toHaveBeenCalledTimes(2);
        } finally { clock.mockRestore(); }
    });

    it('이메일 발송 실패 뒤에는 발송 완료로 표시하지 않고 다시 요청할 수 있어요', async () => {
        fixture.post.mockRejectedValueOnce(new Error('인증 코드를 보내지 못했어요.'));
        render(<MfaFlow page initialView={{ purpose: 'RISK_LOGIN', emailAvailable: true }} />);
        fireEvent.click(screen.getByRole('button', { name: '이메일 코드로 확인' }));
        fireEvent.click(screen.getByRole('button', { name: '코드발송' }));
        await waitFor(() => expect(fixture.message.error).toHaveBeenCalledExactlyOnceWith('인증 코드를 보내지 못했어요.'));
        expect(screen.getByRole('button', { name: '코드발송' })).toBeEnabled();
        expect(screen.queryByText('인증 코드를 보냈어요. 계정 이메일에서 확인해주세요.')).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: '확인', exact: true })).toBeDisabled();
    });

    it('사업자는 서버가 허용한 등록 유예 후 로그인하고 인증 완료로 기록하지 않아요', async () => {
        fixture.post.mockResolvedValue(null);
        fixture.get.mockResolvedValue({ id: 8, role: 'BUSINESS' });
        const done = vi.fn();
        render(<MfaFlow initialView={{ purpose: 'LOGIN', enrollmentRequired: true, canDeferEnrollment: true }} onDone={done} />);
        const skip = screen.getByRole('button', { name: '다음에 할게요' });
        expect(skip.parentElement).toHaveClass('reserve-auth-secondary-actions');
        fireEvent.click(skip);
        await waitFor(() => expect(done).toHaveBeenCalledWith({ id: 8, role: 'BUSINESS' }));
        expect(fixture.post).toHaveBeenCalledWith('/api/auth/mfa/defer', undefined, expect.anything());
        expect(fixture.post.mock.calls.some(([path]) => path.endsWith('/finish'))).toBe(false);
    });
    it('관리자의 추가 인증에는 등록 유예를 표시하지 않아요', () => {
        render(<MfaFlow initialView={{ purpose: 'LOGIN', enrollmentRequired: true, canDeferEnrollment: false }} />);
        expect(screen.queryByRole('button', { name: '다음에 할게요' })).toBeNull();
    });

    beforeEach(() => {
        vi.resetAllMocks();
        fixture.login.mockImplementation((member, offer) => { if (offer) loginWithAccountBoundary(member, offer); });
        useAuthStore.setState({ login: fixture.login, user: null, isLoggedIn: false, browserRegistrationReference: null });
    });
    it.each([['USER', 'passkey', true], ['BUSINESS', 'totp', false]])('%s 최초 %s 등록에 로그인 필수 여부를 함께 보내요', async (role, kind, required) => {
        useAuthStore.setState({ user: { id: 7, role }, isLoggedIn: true, authRestoring: false });
        fixture.post.mockImplementation(async path => {
            if (path.endsWith('/passkey/options')) return 'options';
            if (path.endsWith('/totp/setup')) return { secret: 'SYNTHETIC', uri: 'otpauth://totp/fixture?secret=SYNTHETIC' };
            if (path.endsWith('/confirm')) return { codes: ['synthetic-policy-code'] };
            return null;
        });
        fixture.get.mockResolvedValue({ id: 7, role });
        performPasskey.mockResolvedValue('signed-credential');
        render(<MfaFlow initialView={{ purpose: 'MANAGE', verified: true, enrollmentRequired: true }}
            settings={{ required: false, enabled: false, credentials: [] }} />);
        const choice = screen.getByRole('checkbox', { name: '로그인 시 추가 인증 필수' });
        expect(choice).toBeChecked();
        if (!required) fireEvent.click(choice);
        fireEvent.click(screen.getByRole('button', { name: kind === 'passkey' ? '패스키 추가' : '인증 앱 연결' }));
        if (kind === 'totp') {
            fireEvent.change(await screen.findByLabelText('인증 앱 코드'), { target: { value: '123456' } });
            fireEvent.click(screen.getByRole('button', { name: '등록', exact: true }));
        }
        await screen.findByText('synthetic-policy-code');
        expect(fixture.post).toHaveBeenCalledWith(`/api/auth/mfa/${kind}/confirm`,
            expect.objectContaining({ loginRequired: required }), expect.anything());
        fireEvent.click(screen.getByRole('button', { name: '보관했어요' }));
        await waitFor(() => expect(useAuthStore.getState().authRestoring).toBe(false));
    });
    it('관리자 등록은 추가 인증 선택을 표시하지 않아요', () => {
        useAuthStore.setState({ user: { id: 7, role: 'ADMIN' }, isLoggedIn: true });
        render(<MfaFlow initialView={{ purpose: 'MANAGE', verified: true, enrollmentRequired: true }}
            settings={{ required: true, enabled: false, credentials: [] }} />);
        expect(screen.queryByRole('checkbox', { name: '로그인 시 추가 인증 필수' })).toBeNull();
    });
    it('설정에서 연 추가 인증은 폼으로 내려가고 포커스를 옮겨요', async () => {
        render(<MfaFlow settings={{ credentials: [] }} initialView={{ purpose: 'MANAGE', passkeyAvailable: true }} />);
        const section = screen.getByRole('region', { name: '추가 인증' });
        await waitFor(() => expect(document.activeElement).toBe(section));
        expect(performPasskey).not.toHaveBeenCalled();
        expect(fixture.post).not.toHaveBeenCalled();
    });
    it('연필로 처음 연 패널은 화면을 내리지 않고 다음 인증 단계의 이동은 유지해요', async () => {
        render(<><button type="button">관리 연필</button><MfaFlow revealOnMount={false} settings={{ credentials: [] }}
            initialView={{ purpose: 'MANAGE', passkeyAvailable: true }} /></>);
        const trigger = screen.getByRole('button', { name: '관리 연필' });
        trigger.focus();
        const section = screen.getByRole('region', { name: '추가 인증' });
        section.scrollIntoView = vi.fn();
        await act(async () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        expect(section.scrollIntoView).not.toHaveBeenCalled();
        expect(trigger).toHaveFocus();
        fireEvent.click(screen.getByRole('button', { name: '복구코드로 확인' }));
        await waitFor(() => expect(section.scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' }));
        expect(section).toHaveFocus();
        expect(screen.getByLabelText('복구코드')).toBeVisible();
        expect(fixture.post).not.toHaveBeenCalled();
    });
    it('패스키는 WebAuthn 등록을 사용하고 인증 앱 설정과 구분해요', async () => {
        fixture.post.mockImplementation(path => Promise.resolve(path.endsWith('/passkey/options') ? 'synthetic-options' : { codes: ['SYNTHETIC-CODE'] }));
        performPasskey.mockResolvedValue('synthetic-credential');
        render(<MfaFlow initialView={{ enrollmentRequired: true }} />);
        expect(screen.getByRole('heading', { name: '패스키 등록하기' })).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: '패스키 추가' }));
        await screen.findByRole('heading', { name: '복구코드 보관' });
        expect(performPasskey).toHaveBeenCalledWith('synthetic-options', true, expect.any(AbortSignal), undefined);
        expect(fixture.post.mock.calls.some(([path]) => path.endsWith('/totp/setup'))).toBe(false);
    });
    it('복구코드를 확인하기 전에는 로그인 완료를 요청하지 않아요', async () => {
        fixture.post.mockImplementation(path => {
            if (path.endsWith('/totp/setup')) return Promise.resolve({ secret: 'SYNTHETIC', uri: 'otpauth://totp/fixture?secret=SYNTHETIC' });
            if (path.endsWith('/totp/confirm')) return Promise.resolve({ codes: ['synthetic-recovery-one'] });
            return Promise.resolve(null);
        });
        fixture.get.mockResolvedValue({ id: 1, name: '합성 회원' });
        const done = vi.fn();
        render(<MfaFlow initialView={{ mfaRequired: true, enrollmentRequired: true }} onDone={done} />);
        fireEvent.click(screen.getByRole('button', { name: '인증 앱 연결' }));
        const code = await screen.findByLabelText('인증 앱 코드');
        expect(screen.getByRole('heading', { name: '인증 앱 연결' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: '인증 앱 등록 키 복사' })).toBeInTheDocument();
        fireEvent.change(code, { target: { value: '123456' } });
        fireEvent.click(screen.getByRole('button', { name: '등록', exact: true }));
        await screen.findByText('synthetic-recovery-one');
        expect(screen.getByRole('region', { name: '추가 인증' })).toHaveAttribute('data-sentry-block');
        expect(fixture.post).not.toHaveBeenCalledWith('/api/auth/mfa/finish', expect.anything(), expect.anything());
        expect(fixture.login).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', { name: '보관했어요' }));
        await waitFor(() => expect(fixture.login).toHaveBeenCalledWith({ id: 1, name: '합성 회원' }));
        expect(done).toHaveBeenCalledTimes(1);
    });
    it('복구코드 본인 확인의 세션 교체 동안 개인 요청을 멈추고 관리 폼을 이어가요', async () => {
        let resolve;
        fixture.post.mockImplementation(() => new Promise(done => { resolve = done; }));
        useAuthStore.setState({ user: { id: 7 }, isLoggedIn: true, authRestoring: false });
        const done = vi.fn();
        render(<MfaFlow initialView={{ purpose: 'MANAGE', passkeyAvailable: true, recoveryCodeAvailable: true }}
            settings={{ required: true, credentials: [{ id: 'totp', kind: 'TOTP' }] }} onDone={done} />);
        fireEvent.click(screen.getByRole('button', { name: '복구코드로 확인' }));
        fireEvent.change(screen.getByLabelText('복구코드'), { target: { value: 'synthetic-code' } });
        fireEvent.click(screen.getByRole('button', { name: '확인', exact: true }));
        await waitFor(() => expect(useAuthStore.getState().authRestoring).toBe(true));

        await act(async () => resolve({ purpose: 'MANAGE', verified: true }));

        expect(await screen.findByRole('button', { name: '복구코드 재발급' })).toBeInTheDocument();
        expect(useAuthStore.getState().authRestoring).toBe(false);
        expect(fixture.post).toHaveBeenCalledTimes(1);
        expect(fixture.post).toHaveBeenCalledWith('/api/auth/mfa/verify', { kind: 'BACKUP', proof: 'synthetic-code' }, expect.anything());
        expect(fixture.login).not.toHaveBeenCalled();
        expect(done).not.toHaveBeenCalled();
    });
    it('인증 수단 선택에서 뒤로 가는 동안 패스키 버튼에는 로딩을 표시하지 않아요', async () => {
        const pending = Promise.withResolvers();
        const cancel = vi.fn();
        fixture.post.mockReturnValueOnce(pending.promise);
        render(<MfaFlow page initialView={{ purpose: 'LOGIN', passkeyAvailable: true, totpAvailable: true }} onCancel={cancel} />);
        act(() => expect(requestAuthenticationBack()).toBe(true));
        const passkey = screen.getByRole('button', { name: '패스키로 확인' });
        expect(passkey).toBeDisabled();
        expect(passkey).not.toHaveAttribute('aria-busy');
        expect(cancel).not.toHaveBeenCalled();
        await act(async () => pending.resolve(null));
        expect(cancel).toHaveBeenCalledOnce();
        expect(fixture.post).toHaveBeenCalledExactlyOnceWith('/api/auth/mfa/cancel', undefined, expect.anything());
    });
    it('인증 수단 해제는 누른 행에서만 로딩하고 실패하면 다시 선택할 수 있어요', async () => {
        const pending = Promise.withResolvers();
        fixture.post.mockReturnValueOnce(pending.promise);
        render(<MfaFlow initialView={{ purpose: 'MANAGE', verified: true }} settings={{ required: false,
            credentials: [{ id: 'phone', kind: 'PASSKEY', name: '모바일' }, { id: 'pc', kind: 'PASSKEY', name: 'PC' }] }} />);
        const remove = screen.getByRole('button', { name: '모바일 해제' });
        const other = screen.getByRole('button', { name: 'PC 해제' });
        fireEvent.click(remove);
        fireEvent.click(other);
        await waitFor(() => expect(fixture.post).toHaveBeenCalledExactlyOnceWith('/api/auth/mfa/remove', { id: 'phone' }, expect.anything()));
        expect(remove).toHaveAttribute('aria-busy', 'true');
        expect(other).not.toHaveAttribute('aria-busy');
        expect(other).toBeDisabled();
        await act(async () => pending.reject(new Error('일시 오류')));
        expect(remove).toBeEnabled();
        expect(other).toBeEnabled();
    });
    it.each(['인증 앱 연결', '복구코드 재발급'])('계정이 바뀌면 이전 계정의 %s 응답을 표시하지 않아요', async name => {
        const pending = Promise.withResolvers();
        useAuthStore.setState({ user: { id: 7, role: 'USER' }, isLoggedIn: true });
        fixture.post.mockReturnValueOnce(pending.promise);
        render(<MfaFlow initialView={{ purpose: 'MANAGE', verified: true }} settings={{ required: false,
            credentials: [{ id: 'phone', kind: 'PASSKEY', name: '모바일' }] }} />);
        const submit = screen.getByRole('button', { name });
        fireEvent.click(submit);
        await waitFor(() => expect(fixture.post).toHaveBeenCalledOnce());
        expect(submit).toHaveAttribute('aria-busy', 'true');
        await act(async () => {
            useAuthStore.getState().expireSession();
            useAuthStore.setState({ user: { id: 8, role: 'USER' }, isLoggedIn: true });
            pending.resolve({ secret: 'SYNTHETIC', uri: 'otpauth://totp/fixture?secret=SYNTHETIC', codes: ['synthetic-recovery'] });
        });
        expect(screen.queryByLabelText('인증 앱 코드')).toBeNull();
        expect(screen.queryByText('synthetic-recovery')).toBeNull();
    });
    it('취소한 임시 인증을 서버에서 폐기한 뒤 화면을 닫아요', async () => {
        const cancel = vi.fn();
        fixture.post.mockResolvedValue(null);
        render(<MfaFlow initialView={{ mfaRequired: true, purpose: 'LOGIN' }} onCancel={cancel} />);
        expect(screen.queryByRole('button', { name: '취소' })).toBeNull();
        act(() => expect(requestAuthenticationBack()).toBe(true));
        await waitFor(() => expect(cancel).toHaveBeenCalledTimes(1));
        expect(fixture.post).toHaveBeenCalledWith('/api/auth/mfa/cancel', undefined, expect.anything());
    });
    it('세션 복원 뒤 늦게 도착한 이전 상태를 표시하지 않아요', async () => {
        let oldResult;
        fixture.post.mockImplementationOnce(() => new Promise(resolve => { oldResult = resolve; }))
            .mockResolvedValueOnce({ purpose: 'LOGIN', totpAvailable: true });
        useAuthStore.setState({ sessionRevision: 1 });
        render(<MfaFlow />);
        act(() => useAuthStore.setState({ sessionRevision: 2 }));
        expect(await screen.findByLabelText('인증 앱 코드')).toBeInTheDocument();
        await act(async () => oldResult({ purpose: 'LOGIN', passkeyAvailable: true }));
        expect(screen.queryByRole('button', { name: '패스키로 확인' })).toBeNull();
        expect(performPasskey).not.toHaveBeenCalled();
    });
    it('등록 화면은 제목을 한 번만 표시하고 두 인증 수단을 한 줄에 배치해요', () => {
        render(<MfaFlow page initialView={{ enrollmentRequired: true }} />);
        expect(screen.getAllByRole('heading')).toHaveLength(1);
        expect(screen.getByRole('heading', { name: '패스키 등록하기' })).toBeInTheDocument();
        const passkey = screen.getByRole('button', { name: '패스키 추가' });
        expect(passkey.parentElement).toBe(screen.getByRole('button', { name: '인증 앱 연결' }).parentElement);
        expect(passkey.parentElement).toHaveClass('reserve-login-actions');
        expect(screen.queryByRole('button', { name: '취소' })).toBeNull();
    });
    it('인증 앱 설정에서 뒤로 가면 방법 선택으로 돌아가고 다음 뒤로 가기에서만 폐기해요', async () => {
        fixture.post.mockResolvedValue({ secret: 'SYNTHETIC', uri: 'otpauth://totp/fixture?secret=SYNTHETIC' });
        const cancel = vi.fn();
        render(<MfaFlow initialView={{ enrollmentRequired: true }} onCancel={cancel} />);
        fireEvent.click(screen.getByRole('button', { name: '인증 앱 연결' }));
        await screen.findByLabelText('인증 앱 코드');
        act(() => requestAuthenticationBack());
        expect(screen.getByRole('button', { name: '패스키 추가' })).toBeInTheDocument();
        expect(fixture.post.mock.calls.some(([path]) => path.endsWith('/cancel'))).toBe(false);
        act(() => requestAuthenticationBack());
        await waitFor(() => expect(cancel).toHaveBeenCalledTimes(1));
    });
    it.each([true, false])('패스키 취소와 틀린 코드는 같은 수단 선택으로 돌아와요 (로그인 %s)', async page => {
        const view = { purpose: page ? 'LOGIN' : 'MANAGE', passkeyAvailable: true, totpAvailable: true, recoveryCodeAvailable: true };
        fixture.post.mockImplementation(async path => {
            if (path.endsWith('/verify')) throw Object.assign(new Error('인증 정보를 확인하지 못했어요.'), { status: 400 });
            return path.endsWith('/status') ? view : 'options';
        });
        performPasskey.mockRejectedValue(new DOMException('cancelled', 'NotAllowedError'));
        const onCancel = vi.fn();
        render(page ? <MfaFlow page onCancel={onCancel} />
            : <MfaFlow initialView={view} settings={{ required: true, credentials: [] }} onCancel={onCancel} />);
        const choices = within(await screen.findByRole('group', { name: '인증 수단' }));
        const passkey = choices.getByRole('button', { name: '패스키로 확인' });
        const totp = choices.getByRole('button', { name: '인증 앱 코드로 확인' });
        expect(choices.getByRole('button', { name: '복구코드로 확인' })).toBeEnabled();
        expect(performPasskey).not.toHaveBeenCalled();
        fireEvent.click(passkey);
        await waitFor(() => expect(fixture.message.info).toHaveBeenCalledWith('패스키 인증을 취소했어요. 인증 수단을 다시 선택해주세요.'));
        expect(performPasskey).toHaveBeenCalledTimes(1);
        expect(passkey).toBeEnabled();
        expect(screen.queryByLabelText('인증 앱 코드')).toBeNull();

        fireEvent.click(totp);
        fireEvent.change(screen.getByLabelText('인증 앱 코드'), { target: { value: '123456' } });
        fireEvent.click(screen.getByRole('button', { name: '확인', exact: true }));
        const restored = within(await screen.findByRole('group', { name: '인증 수단' }));
        expect(fixture.message.error).toHaveBeenCalledExactlyOnceWith('인증 정보를 확인하지 못했어요.');
        expect(restored.getByRole('button', { name: '패스키로 확인' })).toBeEnabled();
        fireEvent.click(restored.getByRole('button', { name: '인증 앱 코드로 확인' }));
        expect(screen.getByLabelText('인증 앱 코드')).toHaveValue('');
        const previous = screen.getByRole('button', { name: '이전' });
        const confirm = screen.getByRole('button', { name: '확인', exact: true });
        expect(previous.parentElement).toHaveClass('reserve-login-actions');
        expect([...previous.parentElement.children]).toEqual([previous, confirm]);
        fireEvent.click(previous);
        expect(screen.getByRole('group', { name: '인증 수단' })).toBeInTheDocument();
        expect(fixture.post).toHaveBeenCalledWith('/api/auth/mfa/verify', { kind: 'TOTP', proof: '123456' }, expect.anything());
        expect(fixture.post.mock.calls.some(([path]) => path.endsWith('/cancel') || path.endsWith('/finish'))).toBe(false);
        expect(onCancel).not.toHaveBeenCalled();
        expect(fixture.login).not.toHaveBeenCalled();
    });
    it('인증 관리의 패스키 버튼도 브라우저 인증을 한 번만 요청해요', async () => {
        fixture.post.mockImplementation(path => Promise.resolve(path.endsWith('/verify')
            ? { purpose: 'MANAGE', verified: true } : 'options'));
        performPasskey.mockResolvedValue('signed-credential');
        render(<MfaFlow initialView={{ purpose: 'MANAGE', passkeyAvailable: true }} settings={{ required: true, credentials: [] }} />);
        expect(screen.queryByRole('button', { name: '패스키 추가' })).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: '패스키로 확인' }));
        expect(await screen.findByRole('heading', { name: '인증 수단 관리' })).toBeInTheDocument();
        expect(performPasskey).toHaveBeenCalledTimes(1);
        expect(fixture.post.mock.calls.some(([path]) => path.endsWith('/finish'))).toBe(false);
    });
    it.each([false, true])('미등록 상태에서는 추가 도구만 표시하고 복구·전체 해제를 제공하지 않아요 (필수 %s)', required => {
        render(<MfaFlow initialView={{ purpose: 'MANAGE', verified: true }} settings={{ required, credentials: [] }} />);
        expect(screen.getByRole('button', { name: '패스키 추가' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: '인증 앱 연결' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: '복구코드 재발급' })).toBeNull();
        expect(screen.queryByRole('button', { name: '추가 인증 전체 해제' })).toBeNull();
        expect(fixture.post).not.toHaveBeenCalled();
    });
    it.each([false, true])('인증 관리 도구는 같은 크기의 아이콘으로 표시하고 마지막 관리자 수단을 보호해요 (필수 %s)', required => {
        render(<MfaFlow initialView={{ purpose: 'MANAGE', verified: true }}
            settings={{ required, credentials: [{ id: 'synthetic-key', kind: 'PASSKEY', name: '합성 패스키' }] }} />);
        const add = screen.getByRole('button', { name: '패스키 추가' });
        const totp = screen.getByRole('button', { name: '인증 앱 연결' });
        const recovery = screen.getByRole('button', { name: '복구코드 재발급' });
        const actions = [add, totp, recovery];
        expect(add.closest('.reserve-mfa-management-actions')).toBe(totp.closest('.reserve-mfa-management-actions'));
        expect(add.closest('.reserve-mfa-management-actions')).toBe(recovery.closest('.reserve-mfa-management-actions'));
        expect(recovery.closest('.reserve-mfa-management-actions')).toHaveClass('reserve-mfa-management-actions--secondary');
        expect(document.querySelectorAll('.reserve-mfa-management-actions')).toHaveLength(1);
        if (!required) {
            const disable = screen.getByRole('button', { name: '추가 인증 전체 해제' });
            expect(disable.closest('.reserve-mfa-management-actions')).toBe(recovery.closest('.reserve-mfa-management-actions'));
            actions.push(disable);
        } else expect(screen.queryByRole('button', { name: '추가 인증 전체 해제' })).toBeNull();
        for (const action of actions) {
            expect(action).toHaveClass('reserve-icon-tool');
            expect(action.closest('.reserve-mfa-management-actions')).toBeInTheDocument();
            expect(action.textContent).toBe('');
        }
        expect(fixture.post).not.toHaveBeenCalled();
    });
    it('작은 화면에서도 관리 도구와 확인 도구는 오른쪽 기준으로 줄바꿈해요', () => {
        const stylesheet = postcss.parse(readFileSync('src/styles/global/account-security.css', 'utf8'));
        const styles = selector => {
            const result = {};
            stylesheet.walkRules(selector, rule => rule.walkDecls(decl => { result[decl.prop] = decl.value; }));
            return result;
        };
        expect(styles('.reserve-mfa-management-actions')).toMatchObject({ display: 'flex', 'align-items': 'center',
            'justify-content': 'flex-end', 'flex-wrap': 'wrap', gap: '8px' });
        expect(styles('.reserve-mfa-verification-actions')).toMatchObject({ 'justify-content': 'flex-end', 'align-items': 'center', gap: '8px' });
        expect(styles('.reserve-mfa-flow--settings .reserve-auth-secondary-actions')['justify-content']).toBe('flex-end');
        expect(styles('.reserve-mfa-manual-key > .reserve-copyable-text')).toMatchObject({ display: 'flex', 'justify-content': 'space-between', width: '100%' });
        expect(styles('.reserve-login-security-surface')).toMatchObject({ background: 'var(--c-bg-paper)',
            border: '1px solid var(--c-text-primary)', padding: '16px', 'border-radius': '12px' });
        expect(styles('.reserve-mfa-management-actions--secondary')['margin-top']).toBe('8px');
    });
    it('인증 앱의 이전과 등록은 같은 실행 행에 있고 이전은 등록을 제출하지 않아요', async () => {
        fixture.post.mockResolvedValue({ secret: 'SYNTHETIC', uri: 'otpauth://totp/fixture?secret=SYNTHETIC' });
        render(<MfaFlow initialView={{ purpose: 'MANAGE', verified: true }} settings={{ required: true, credentials: [] }} />);
        fireEvent.click(screen.getByRole('button', { name: '인증 앱 연결' }));
        await screen.findByLabelText('인증 앱 코드');
        const back = screen.getByRole('button', { name: '이전' });
        const submit = screen.getByRole('button', { name: '등록', exact: true });
        expect(back.parentElement).toHaveClass('reserve-login-actions');
        expect(back.parentElement).toBe(submit.parentElement);
        expect(back).toHaveAttribute('type', 'button');
        expect(submit).toHaveAttribute('type', 'submit');
        fireEvent.click(back);
        await screen.findByRole('heading', { name: '인증 수단 관리' });
        expect(screen.queryByLabelText('인증 앱 코드')).toBeNull();
        expect(fixture.post.mock.calls.every(([path]) => path.endsWith('/totp/setup'))).toBe(true);
    });
    it('관리 화면은 등록 환경을 표시하고 이름이나 로그인 상태를 자동으로 변경하지 않아요', () => {
        const cancel = vi.fn();
        const settings = { required: true, credentials: [{ id: 'synthetic-key', kind: 'PASSKEY', name: '모바일 · Chrome' }] };
        render(<MfaFlow initialView={{ purpose: 'MANAGE', verified: true }} settings={settings} onCancel={cancel} />);
        expect(screen.getByText('모바일 · Chrome')).toBeInTheDocument();
        expect(screen.queryByRole('textbox')).toBeNull();
        expect(fixture.post).not.toHaveBeenCalled();
        expect(fixture.login).not.toHaveBeenCalled();
        expect(cancel).not.toHaveBeenCalled();
    });
    it('새 패스키의 서버 등록 요청이 거절되면 브라우저 등록과 로그인 완료를 실행하지 않아요', async () => {
        fixture.post.mockRejectedValue(new Error('기존 인증 수단으로 다시 확인해주세요.'));
        render(<MfaFlow initialView={{ purpose: 'MANAGE', verified: true }} settings={{ required: true, credentials: [] }} />);
        fireEvent.click(screen.getByRole('button', { name: '패스키 추가' }));
        await waitFor(() => expect(fixture.message.error).toHaveBeenCalledWith('기존 인증 수단으로 다시 확인해주세요.'));
        expect(screen.queryByRole('alert')).toBeNull();
        expect(fixture.post).toHaveBeenCalledExactlyOnceWith('/api/auth/mfa/passkey/options', { registration: true }, expect.anything());
        expect(performPasskey).not.toHaveBeenCalled();
        expect(fixture.login).not.toHaveBeenCalled();
    });
    it('환경 정보가 없는 기존 패스키는 현재 접속 기기로 바꾸지 않아요', () => {
        render(<MfaFlow initialView={{ purpose: 'MANAGE', verified: true }}
            settings={{ required: true, credentials: [{ id: 'synthetic-key', kind: 'PASSKEY' }] }} />);
        expect(screen.getByRole('group', { name: '패스키 인증 수단' })).toBeInTheDocument();
        expect(screen.queryByLabelText('기기 이름')).toBeNull();
        expect(fixture.post).not.toHaveBeenCalled();
    });
    it.each([
        [{ passkeyOnly: true, totpAvailable: true, recoveryCodeAvailable: true }, ['패스키로 확인']],
        [{ totpAvailable: true, recoveryCodeAvailable: false }, ['패스키로 확인', '인증 앱 코드로 확인']],
        [{ recoveryCodeAvailable: true }, ['패스키로 확인', '복구코드로 확인']],
    ])('사용 가능한 인증 수단을 두 열의 텍스트 버튼으로 보여줘요 (%j)', (availability, labels) => {
        render(<MfaFlow page initialView={{ purpose: 'LOGIN', passkeyAvailable: true, ...availability }} />);
        const group = screen.getByRole('group', { name: '인증 수단' });
        expect(group).toHaveClass('reserve-login-actions');
        const buttons = within(group).getAllByRole('button');
        expect(buttons.map(button => button.textContent)).toEqual(labels.map(label => label.replace(/로 확인$/, '')));
        buttons.forEach((button, index) => expect(button).toHaveAccessibleName(labels[index]));
        expect(group.querySelector('svg')).toBeNull();
    });
    it('외부 연필 닫기는 설정 중인 인증 앱도 서버에서 폐기하고 중복 요청을 막아요', async () => {
        const ref = createRef();
        let finish;
        const cancel = vi.fn();
        fixture.post.mockImplementation(path => path.endsWith('/totp/setup')
            ? Promise.resolve({ secret: 'SYNTHETIC', uri: 'otpauth://totp/fixture?secret=SYNTHETIC' })
            : new Promise(resolve => { finish = resolve; }));
        render(<MfaFlow ref={ref} initialView={{ purpose: 'MANAGE', verified: true }} settings={{ required: true, credentials: [] }} onCancel={cancel} />);
        fireEvent.click(screen.getByRole('button', { name: '인증 앱 연결' }));
        await screen.findByLabelText('인증 앱 코드');
        act(() => { ref.current.cancel(); ref.current.cancel(); });
        expect(cancel).not.toHaveBeenCalled();
        expect(fixture.post.mock.calls.filter(([path]) => path.endsWith('/cancel'))).toHaveLength(1);
        await act(async () => finish(null));
        expect(cancel).toHaveBeenCalledTimes(1);
    });
    it('인증 화면의 단계 전환만 한 번 움직이고 요청 대기 중에는 다시 움직이지 않아요', async () => {
        const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'animate');
        const animate = vi.fn(() => ({ cancel: vi.fn() }));
        Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value: animate });
        fixture.post.mockImplementation(path => Promise.resolve(path.endsWith('/totp/setup')
            ? { secret: 'SYNTHETIC', uri: 'otpauth://totp/fixture?secret=SYNTHETIC' } : { codes: ['synthetic-recovery'] }));
        const view = render(<MfaFlow initialView={{ enrollmentRequired: true }} />);
        try {
            expect(animate).not.toHaveBeenCalled();
            fireEvent.click(screen.getByRole('button', { name: '인증 앱 연결' }));
            const code = await screen.findByLabelText('인증 앱 코드');
            expect(animate).toHaveBeenCalledTimes(1);
            fireEvent.change(code, { target: { value: '123456' } });
            expect(animate).toHaveBeenCalledTimes(1);
            fireEvent.click(screen.getByRole('button', { name: '등록', exact: true }));
            await screen.findByText('synthetic-recovery');
            expect(animate).toHaveBeenCalledTimes(2);
        } finally {
            view.unmount();
            if (original) Object.defineProperty(HTMLElement.prototype, 'animate', original);
            else delete HTMLElement.prototype.animate;
        }
    });

    it('잘못된 추가 인증으로 기존 로그인 단계를 완료하지 않아요', async () => {
        fixture.post.mockRejectedValue(new Error('코드를 확인해주세요.'));
        render(<MfaFlow initialView={{ mfaRequired: true, enrollmentRequired: false, totpAvailable: true, purpose: 'LOGIN' }} />);
        fireEvent.change(screen.getByLabelText('인증 앱 코드'), { target: { value: '123456' } });
        fireEvent.click(screen.getByRole('button', { name: '확인', exact: true }));
        await waitFor(() => expect(fixture.message.error).toHaveBeenCalledWith('코드를 확인해주세요.'));
        expect(screen.queryByRole('alert')).toBeNull();
        expect(fixture.login).not.toHaveBeenCalled();
    });
    it('다른 인증 수단이 남으면 현재 브라우저의 새 쿠키를 확인하고 관리 화면을 닫아요', async () => {
        const done = vi.fn(), logout = vi.fn();
        useAuthStore.setState({ user: { id: 7, role: 'ADMIN' }, isLoggedIn: true, logout });
        fixture.post.mockResolvedValue({ sessionRenewed: true });
        fixture.get.mockResolvedValue({ id: 7, role: 'ADMIN' });
        render(<MfaFlow initialView={{ purpose: 'MANAGE', verified: true }} settings={{ required: true,
            credentials: [{ id: 'old-phone', kind: 'PASSKEY', name: '다른 기기 패스키' }, { id: 'pc', kind: 'PASSKEY', name: 'PC · Chrome' }] }} onDone={done} />);
        fireEvent.click(screen.getByRole('button', { name: '다른 기기 패스키 해제' }));
        await waitFor(() => expect(done).toHaveBeenCalledWith({ id: 7, role: 'ADMIN' }));
        expect(logout).not.toHaveBeenCalled();
        expect(fixture.login).not.toHaveBeenCalled();
        expect(fixture.get).toHaveBeenCalledWith('/api/member/me', expect.objectContaining({ skipAuthRefresh: true }));
        expect(fixture.message.success).toHaveBeenCalledExactlyOnceWith('패스키를 해제했어요.');
    });
    it.each(['remove', 'disable'])('선택 인증의 마지막 수단도 %s 후 현재 브라우저를 유지하고 완료를 알려요', async path => {
        const done = vi.fn(), logout = vi.fn();
        const member = { id: 7, role: 'USER' };
        useAuthStore.setState({ user: member, isLoggedIn: true, logout });
        fixture.post.mockResolvedValue({ sessionRenewed: true });
        fixture.get.mockResolvedValue(member);
        render(<MfaFlow initialView={{ purpose: 'MANAGE', verified: true }}
            settings={{ required: false, credentials: [{ id: 'pc', kind: 'PASSKEY', name: 'PC' }] }} onDone={done} />);
        fireEvent.click(screen.getByRole('button', { name: path === 'remove' ? 'PC 해제' : '추가 인증 전체 해제', exact: true }));
        await waitFor(() => expect(done).toHaveBeenCalledWith(member));
        expect(logout).not.toHaveBeenCalled();
        expect(useAuthStore.getState().isLoggedIn).toBe(true);
        expect(fixture.message.success).toHaveBeenCalledExactlyOnceWith(path === 'remove' ? '패스키를 해제했어요.' : '추가 인증을 해제했어요.');
        expect(fixture.post).toHaveBeenCalledWith('/api/auth/mfa/' + path, path === 'remove' ? { id: 'pc' } : { keepCurrentSession: true }, expect.anything());
        expect(fixture.post).toHaveBeenCalledTimes(1);
    });
    it('해제 뒤 회원 조회만 실패하면 해제를 재요청하지 않고 같은 결과를 이어서 확인해요', async () => {
        const done = vi.fn(), logout = vi.fn();
        const member = { id: 7, role: 'USER' };
        useAuthStore.setState({ user: member, isLoggedIn: true, logout });
        fixture.post.mockResolvedValue({ sessionRenewed: true });
        fixture.get.mockRejectedValueOnce(new Error('조회 지연')).mockResolvedValue(member);
        render(<MfaFlow initialView={{ purpose: 'MANAGE', verified: true }}
            settings={{ required: false, credentials: [{ id: 'pc', kind: 'PASSKEY', name: 'PC' }] }} onDone={done} />);
        const remove = screen.getByRole('button', { name: 'PC 해제', exact: true });
        fireEvent.click(remove);
        await waitFor(() => expect(fixture.message.error).toHaveBeenCalledWith('인증 수단은 해제했지만 계정 정보를 불러오지 못했어요. 같은 버튼으로 다시 확인해주세요.'));
        await waitFor(() => expect(remove).toBeEnabled());
        fireEvent.click(remove);
        await waitFor(() => expect(done).toHaveBeenCalledWith(member));
        expect(fixture.post).toHaveBeenCalledTimes(1);
        expect(fixture.get).toHaveBeenCalledTimes(2);
        expect(fixture.message.success).toHaveBeenCalledExactlyOnceWith('패스키를 해제했어요.');
        expect(logout).not.toHaveBeenCalled();
    });
    it('복구코드를 새로 만들지 않는 패스키 추가도 완료 안내와 갱신 세션으로 끝나요', async () => {
        const done = vi.fn(), logout = vi.fn();
        const member = { id: 7, role: 'USER' };
        useAuthStore.setState({ user: member, isLoggedIn: true, logout });
        fixture.post.mockImplementation(path => Promise.resolve(path.endsWith('/passkey/options') ? 'synthetic-options' : { codes: [] }));
        fixture.get.mockResolvedValue(member);
        performPasskey.mockResolvedValue('synthetic-credential');
        render(<MfaFlow initialView={{ purpose: 'MANAGE', verified: true }} settings={{ required: false, credentials: [] }} onDone={done} />);
        fireEvent.click(screen.getByRole('button', { name: '패스키 추가' }));
        await waitFor(() => expect(done).toHaveBeenCalledWith(member));
        expect(logout).not.toHaveBeenCalled();
        expect(fixture.message.success).toHaveBeenCalledExactlyOnceWith('패스키를 등록했어요.');
        expect(fixture.post.mock.calls.filter(([path]) => path.endsWith('/finish'))).toHaveLength(1);
    });
    it('인증 수단 해제 응답 전에 계정이 바뀌면 이전 계정의 화면 갱신을 이어가지 않아요', async () => {
        let complete;
        const done = vi.fn();
        useAuthStore.setState({ user: { id: 7, role: 'ADMIN' }, isLoggedIn: true });
        fixture.post.mockImplementation(() => new Promise(resolve => { complete = resolve; }));
        render(<MfaFlow initialView={{ purpose: 'MANAGE', verified: true }} settings={{ required: true,
            credentials: [{ id: 'phone', kind: 'PASSKEY', name: '모바일' }, { id: 'pc', kind: 'PASSKEY', name: 'PC' }] }} onDone={done} />);
        fireEvent.click(screen.getByRole('button', { name: '모바일 해제' }));
        await waitFor(() => expect(complete).toBeTypeOf('function'));
        await act(async () => {
            useAuthStore.getState().expireSession();
            useAuthStore.setState({ user: { id: 8, role: 'USER' }, isLoggedIn: true });
            complete({ sessionRenewed: true });
        });
        expect(fixture.get).not.toHaveBeenCalled();
        expect(done).not.toHaveBeenCalled();
        expect(useAuthStore.getState().user.id).toBe(8);
        expect(fixture.message.success).not.toHaveBeenCalled();
        expect(fixture.message.info).not.toHaveBeenCalled();
    });

    it.each([[false, false], [true, false], [true, true]])('마지막 인증 수단은 관리자 필수 %s·격리 로컬 허용 %s에 따라 보호해요', async (required, localAdminResetAvailable) => {
        const cancel = vi.fn();
        const logout = vi.fn();
        useAuthStore.setState({ logout });
        fixture.post.mockResolvedValue(null);
        render(<MfaFlow initialView={{ purpose: 'MANAGE', verified: true }}
            settings={{ required, localAdminResetAvailable, credentials: [{ id: 'fixture-passkey', kind: 'PASSKEY', name: '합성 패스키' }] }} onCancel={cancel} />);
        const remove = screen.getByRole('button', { name: '합성 패스키 해제', exact: true });
        if (required && !localAdminResetAvailable) {
            expect(remove).toHaveAttribute('aria-disabled', 'true');
            expect(screen.queryByRole('button', { name: '추가 인증 전체 해제' })).toBeNull();
        } else {
            expect(remove).toBeEnabled();
            fireEvent.click(remove);
            await waitFor(() => expect(cancel).toHaveBeenCalledTimes(1));
            expect(fixture.post).toHaveBeenCalledWith('/api/auth/mfa/remove', { id: 'fixture-passkey' }, expect.anything());
            expect(logout).toHaveBeenCalledTimes(1);
            expect(fixture.message.info).toHaveBeenCalledExactlyOnceWith('패스키를 해제했어요. 다시 로그인해주세요.');
        }
    });
});
