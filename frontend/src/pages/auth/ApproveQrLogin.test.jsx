import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import api from '../../api/axios';
import useAuthStore from '../../store/useAuthStore';
import ApproveQrLogin from './ApproveQrLogin';

vi.mock('../../api/axios', () => ({ default: { get: vi.fn(), post: vi.fn() } }));
const member = { id: 7, role: 'USER', termsAgreed: true, email: 'phone@example.test' };
const request = '00000000-0000-4000-8000-000000000005';
const open = () => render(<MemoryRouter initialEntries={['/qr/approve#request=' + request]}>
    <ApproveQrLogin />
</MemoryRouter>);
const submit = () => {
    fireEvent.change(screen.getByLabelText('화면에 표시된 숫자 6자리'), { target: { value: '003489' } });
    fireEvent.click(screen.getByRole('button', { name: '로그인 승인' }));
};

beforeEach(() => {
    vi.resetAllMocks();
    useAuthStore.getState().login(member);
});

it('승인 중 A에서 B로 바뀌었다가 다시 A로 돌아와도 이전 승인을 표시하지 않아요', async () => {
    const pending = Promise.withResolvers();
    api.post.mockReturnValueOnce(pending.promise);
    open();
    submit();
    expect(api.post).toHaveBeenCalledExactlyOnceWith('/api/auth/qr-login/approve', { id: request, code: '003489' },
        expect.objectContaining({ headers: { 'X-Reserve-Member-Id': '7' } }));
    const { signal } = api.post.mock.calls[0][2];
    act(() => {
        useAuthStore.getState().login({ ...member, id: 8 });
        useAuthStore.getState().login(member);
    });
    expect(signal.aborted).toBe(true);
    await act(async () => pending.resolve(null));
    expect(screen.getByRole('status')).toHaveTextContent('로그인 상태가 변경됐어요.');
    expect(screen.queryByText(/로그인을 승인했어요/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '로그인 승인' })).not.toBeInTheDocument();
});

it('승인을 마치면 입력 안내도 사라지고 중복 승인할 수 없어요', async () => {
    api.post.mockResolvedValueOnce(null);
    open();
    expect(screen.getByText(/직접 연 로그인 화면/)).toBeVisible();
    submit();
    expect(await screen.findByRole('status')).toHaveTextContent('로그인을 승인했어요.');
    expect(screen.queryByText(/직접 연 로그인 화면/)).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'RESERVE 홈' })).toHaveAttribute('href', '/');
});

it.each([{ status: 409 }, { response: { status: 409 } }, { isSessionExpired: true }, { isStaleSession: true }])(
    '다른 탭에서 인증이 변경되면 제출 중 상태를 끝내고 재스캔을 요청해요 %j', async failure => {
        api.post.mockRejectedValueOnce(failure);
        open();
        submit();
        expect(await screen.findByRole('status')).toHaveTextContent('로그인 상태가 변경됐어요.');
        expect(screen.getByRole('link', { name: 'RESERVE 홈' })).toHaveAttribute('href', '/');
        expect(screen.queryByRole('button', { name: '로그인 승인' })).not.toBeInTheDocument();
        expect(api.post).toHaveBeenCalledTimes(1);
    });
