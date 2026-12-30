import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App as AntApp } from 'antd';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import { LoginMethodPasswordProof, LoginMethodPasswordSetup, LoginMethodSocialProof } from './LoginMethodForms';
import PasswordTab from './PasswordTab';
import useAuthStore from '../../store/useAuthStore';

const fixture = vi.hoisted(() => ({
    message: { info: vi.fn(), error: vi.fn(), success: vi.fn() },
    onSubmit: vi.fn(), onSend: vi.fn(), onError: vi.fn(), onCancel: vi.fn(), changePassword: vi.fn(),
}));
vi.mock('../../hooks', () => ({ useMessage: () => ({ message: fixture.message }) }));
vi.mock('../../hooks/useMessage', () => ({ default: () => ({ message: fixture.message }) }));
vi.mock('../../services', () => ({ memberService: { changePassword: fixture.changePassword } }));
const show = component => render(<AntApp><MemoryRouter>{component}</MemoryRouter></AntApp>);
const setup = (props = {}) => show(<LoginMethodPasswordSetup email="member@example.test" busy={false}
    onSend={fixture.onSend} onSubmit={fixture.onSubmit} onError={fixture.onError} onCancel={fixture.onCancel} {...props} />);

beforeEach(() => {
    vi.resetAllMocks();
    useAuthStore.setState({ user: { id: 7, email: 'member@example.test' }, sessionRevision: 70 });
    fixture.onSend.mockResolvedValue({ challengeId: 'challenge', expiresAt: new Date(Date.now() + 300000).toISOString() });
});

it('이메일 설정은 같은 줄에서 닫기와 설정을 제공해요', () => {
    setup();
    const close = screen.getByRole('button', { name: '닫기' });
    const submit = screen.getByRole('button', { name: '이메일 로그인 설정' });
    expect(close.parentElement).toBe(submit.parentElement);
    expect(close.parentElement).toHaveClass('reserve-login-actions');
    expect(submit).toHaveTextContent('설정');
    fireEvent.click(close);
    expect(fixture.onCancel).toHaveBeenCalledOnce();
    expect(fixture.onSubmit).not.toHaveBeenCalled();
});

it('소셜 본인 확인은 목적을 안내하고 폼 제출 없이 선택한 작업만 시작해요', () => {
    show(<form onSubmit={fixture.onSubmit}><LoginMethodSocialProof title="패스키·인증 앱 등록"
        description="본인 확인 후 인증 수단 등록 화면으로 이어져요." provider="naver"
        buttonLabel="패스키·인증 앱 등록 본인 확인" onConfirm={fixture.onSend} onClose={fixture.onCancel} /></form>);
    const proof = screen.getByRole('button', { name: '패스키·인증 앱 등록 본인 확인' });
    expect(screen.getByText('패스키·인증 앱 등록')).toBeVisible();
    expect(screen.getByText('본인 확인 후 인증 수단 등록 화면으로 이어져요.')).toBeVisible();
    const close = screen.getByRole('button', { name: '닫기' });
    expect(close.closest('.reserve-login-panel-heading')).toContainElement(screen.getByText('패스키·인증 앱 등록'));
    fireEvent.click(close);
    expect(fixture.onCancel).toHaveBeenCalledOnce();
    fireEvent.click(proof);
    expect(fixture.onSend).toHaveBeenCalledOnce();
    expect(fixture.onSubmit).not.toHaveBeenCalled();
});

it('요청 중에는 소셜 본인 확인을 다시 시작하지 않아요', () => {
    show(<LoginMethodSocialProof title="이메일 로그인 해제" description="본인 확인 후 해제 여부를 확인해요."
        provider="naver" buttonLabel="이메일 로그인 해제 본인 확인" disabled onConfirm={fixture.onSend} />);
    const proof = screen.getByRole('button', { name: '이메일 로그인 해제 본인 확인' });
    expect(proof).toBeDisabled();
    fireEvent.click(proof);
    expect(fixture.onSend).not.toHaveBeenCalled();
});

it('explains a missing current password, focuses its field and does not submit the proof', async () => {
    show(<LoginMethodPasswordProof busy={false} submitText="연결하기" onSubmit={fixture.onSubmit} onCancel={fixture.onCancel} />);
    fireEvent.click(screen.getByRole('button', { name: '연결하기' }));
    await waitFor(() => expect(fixture.message.info).toHaveBeenCalledWith('현재 비밀번호를 먼저 입력해주세요.'));
    expect(screen.getByLabelText('현재 비밀번호')).toHaveFocus();
    expect(fixture.onSubmit).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('현재 비밀번호'), { target: { value: 'Original123!' } });
    fireEvent.click(screen.getByRole('button', { name: '연결하기' }));
    await waitFor(() => expect(fixture.onSubmit).toHaveBeenCalledWith('Original123!'));
});

it('keeps the confirm and close buttons locked during an authentication request', () => {
    show(<LoginMethodPasswordProof busy submitText="연결하기" onSubmit={fixture.onSubmit} onCancel={fixture.onCancel} />);
    const submit = screen.getByRole('button', { name: '연결하기' });
    const cancel = screen.getByRole('button', { name: '닫기', exact: true });
    expect(submit).toBeDisabled();
    expect(cancel).toBeDisabled();
    fireEvent.click(submit);
    fireEvent.click(cancel);
    expect(fixture.onSubmit).not.toHaveBeenCalled();
    expect(fixture.onCancel).not.toHaveBeenCalled();
});

it('keeps missing-password submission away from the change API and shows its first validation error', async () => {
    show(<PasswordTab />);
    fireEvent.click(screen.getByRole('button', { name: '변경', exact: true }));
    await waitFor(() => expect(fixture.message.info).toHaveBeenCalledWith('현재 비밀번호를 먼저 입력해주세요.'));
    expect(screen.getByPlaceholderText('현재 비밀번호')).toHaveFocus();
    expect(fixture.changePassword).not.toHaveBeenCalled();
});

it('explains an invalid email before sending an email challenge', async () => {
    setup({ email: '' });
    fireEvent.click(screen.getByRole('button', { name: '인증 코드 받기' }));
    await waitFor(() => expect(fixture.message.info).toHaveBeenCalledWith('이메일을 입력해주세요'));
    expect(screen.getByLabelText('로그인 이메일')).toHaveFocus();
    expect(fixture.onSend).not.toHaveBeenCalled();
    expect(fixture.onSubmit).not.toHaveBeenCalled();
});

it('회원가입과 같은 필드 옆 발송 버튼을 쓰고 발급 후에만 코드 입력칸을 펼쳐요', async () => {
    setup();
    const email = screen.getByLabelText('로그인 이메일');
    const send = screen.getByRole('button', { name: '인증 코드 받기' });
    expect(send.parentElement).toBe(email.parentElement);
    expect(send.parentElement).toHaveClass('reserve-form-field-with-button');
    expect(send.textContent).toBe('코드발송');
    expect(screen.queryByLabelText('인증 코드')).toBeNull();
    fireEvent.click(send);
    expect(await screen.findByLabelText('인증 코드')).toBeEnabled();
    expect(screen.getByRole('button', { name: '인증 코드 다시 받기' }).textContent).toBe('재발송');
    expect(fixture.onSend).toHaveBeenCalledExactlyOnceWith('member@example.test');
});

it('발송 중 중복 클릭을 잠그고 실패하면 코드 입력을 열지 않아요', async () => {
    let reject;
    fixture.onSend.mockReturnValue(new Promise((_, fail) => { reject = fail; }));
    setup();
    const send = screen.getByRole('button', { name: '인증 코드 받기' });
    fireEvent.click(send);
    fireEvent.click(send);
    await waitFor(() => expect(fixture.onSend).toHaveBeenCalledTimes(1));
    expect(send).toBeDisabled();
    expect(send).toHaveAttribute('aria-busy', 'true');
    const submit = screen.getByRole('button', { name: '이메일 로그인 설정' });
    expect(submit).toBeDisabled();
    expect(submit).not.toHaveAttribute('aria-busy');
    reject(new Error('발송하지 못했어요.'));
    await waitFor(() => expect(fixture.onError).toHaveBeenCalledWith('발송하지 못했어요.'));
    expect(screen.queryByLabelText('인증 코드')).toBeNull();
    expect(screen.getByRole('button', { name: '인증 코드 받기' })).toBeEnabled();
});

it('explains the missing challenge instead of submitting an email login setup', () => {
    setup();
    const button = screen.getByRole('button', { name: '이메일 로그인 설정' });
    expect(button).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(button);
    expect(fixture.message.info).toHaveBeenCalledWith('먼저 이메일 인증 코드를 받아주세요.');
    expect(fixture.onSubmit).not.toHaveBeenCalled();
});

it('explains a missing code after a challenge arrives and does not set the password', async () => {
    setup();
    fireEvent.click(screen.getByRole('button', { name: '인증 코드 받기' }));
    await screen.findByRole('button', { name: '인증 코드 다시 받기' });
    expect(screen.getByLabelText('인증 코드')).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: '이메일 로그인 설정' }));
    await waitFor(() => expect(fixture.message.info).toHaveBeenCalledWith('6자리 인증 코드를 입력해주세요.'));
    expect(screen.getByLabelText('인증 코드')).toHaveFocus();
    expect(fixture.onSubmit).not.toHaveBeenCalled();
});

it('keeps an expired challenge from reaching password setup even when every input is valid', async () => {
    fixture.onSend.mockResolvedValue({ challengeId: 'expired', expiresAt: new Date(Date.now() - 1000).toISOString() });
    setup();
    fireEvent.click(screen.getByRole('button', { name: '인증 코드 받기' }));
    await screen.findByRole('button', { name: '인증 코드 다시 받기' });
    fireEvent.change(screen.getByLabelText('인증 코드'), { target: { value: '123456' } });
    fireEvent.change(screen.getByLabelText('비밀번호', { exact: true }), { target: { value: 'NewPass123!' } });
    fireEvent.change(screen.getByLabelText('비밀번호 확인'), { target: { value: 'NewPass123!' } });
    fireEvent.click(screen.getByRole('button', { name: '이메일 로그인 설정' }));
    await waitFor(() => expect(fixture.onError).toHaveBeenCalledWith('인증 코드가 만료됐어요. 다시 받아주세요.'));
    expect(fixture.onSubmit).not.toHaveBeenCalled();
});
