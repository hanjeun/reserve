import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import HeaderAccountMenu from './HeaderAccountMenu';
import api from '../../api/axios';
import useMessage from '../../hooks/useMessage';

const { navigate, authState, logout, message, dismissProgress, planQuery } = vi.hoisted(() => ({
    navigate: vi.fn(),
    authState: {
        user: { id: 1, name: '한재은', email: 'han@example.test', role: 'USER' },
        isLoggingOut: false,
        setLoggingOut: vi.fn(),
    },
    logout: vi.fn(),
    message: { loading: vi.fn(), success: vi.fn(), warning: vi.fn() },
    dismissProgress: vi.fn(),
    planQuery: vi.fn(),
}));

vi.mock('react-router-dom', () => ({ useNavigate: () => navigate }));
vi.mock('antd', () => ({
    Dropdown: ({ children, menu }) => (
        <div>
            {children}
            {menu.items.map((item, index) => item.type === 'divider'
                ? <hr key={`divider-${index}`} />
                : <button key={item.key} type="button" disabled={item.disabled} onClick={item.onClick}>{item.label}</button>)}
        </div>
    ),
    Typography: { Text: ({ children }) => <span>{children}</span> },
    Tooltip: ({ children }) => children,
}));
vi.mock('../../api/axios', () => ({ default: { post: vi.fn() } }));
vi.mock('../../store/useAuthStore', () => ({
    default: Object.assign(() => authState, { getState: () => ({ ...authState, logout }) }),
}));
vi.mock('../../hooks/useMessage', () => ({ default: vi.fn() }));
vi.mock('../../hooks/useMemberPlan', () => ({ default: planQuery }));
vi.mock('../common/Avatar', () => ({ default: () => <span aria-hidden="true" /> }));

describe('HeaderAccountMenu logout', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        authState.user = { id: 1, name: '한재은', email: 'han@example.test', role: 'USER' };
        authState.isLoggingOut = false;
        planQuery.mockReturnValue({});
        message.loading.mockReturnValue(dismissProgress);
        useMessage.mockReturnValue({ message });
    });

    it('shows immediate progress and bounds the server logout request to eight seconds', async () => {
        api.post.mockResolvedValue(null);
        const user = userEvent.setup();
        render(<HeaderAccountMenu />);

        await user.click(screen.getByRole('button', { name: '로그아웃' }));

        expect(authState.setLoggingOut).toHaveBeenCalledWith(true);
        expect(message.loading).toHaveBeenCalledWith(expect.objectContaining({
            content: '로그아웃하는 중이에요.', duration: 0,
        }));
        const progress = render(message.loading.mock.calls[0][0].icon);
        expect(screen.getByRole('img', { name: '로딩 중' })).toBeInTheDocument();
        progress.unmount();
        await waitFor(() => expect(api.post).toHaveBeenCalledWith('/api/auth/logout', undefined, {
            timeout: 8000,
            skipAuthRefresh: true,
        }));
        expect(dismissProgress).toHaveBeenCalledTimes(1);
        expect(logout).toHaveBeenCalledTimes(1);
        expect(navigate).toHaveBeenCalledWith('/', { replace: true, state: { reserveRouteMotion: 'from-left' } });
        expect(message.success).toHaveBeenCalledWith('로그아웃했어요.');
    });

    it('still clears this device session when the server logout cannot be confirmed', async () => {
        api.post.mockRejectedValue(new Error('timeout'));
        const user = userEvent.setup();
        render(<HeaderAccountMenu />);

        await user.click(screen.getByRole('button', { name: '로그아웃' }));

        await waitFor(() => expect(logout).toHaveBeenCalledTimes(1));
        expect(navigate).toHaveBeenCalledWith('/', { replace: true, state: { reserveRouteMotion: 'from-left' } });
        expect(message.warning).toHaveBeenCalledWith('이 기기에서 로그아웃했어요. 서버 연결은 확인하지 못했어요.');
    });

    it.each(['USER', 'BUSINESS', 'ADMIN'])('opens personal activity and keeps the store workspace role-gated for %s', async role => {
        authState.user = { ...authState.user, role };
        const accountEntry = { state: { reserveRouteMotion: 'account' } };
        render(<HeaderAccountMenu />);
        await userEvent.click(screen.getByRole('button', { name: '프로필' }));
        expect(navigate).toHaveBeenCalledWith('/profile', accountEntry);
        const stores = screen.queryByRole('button', { name: '내 가게' });
        if (role === 'USER') {
            expect(stores).not.toBeInTheDocument();
            expect(screen.queryByRole('button', { name: '사업자 패널' })).not.toBeInTheDocument();
            await userEvent.click(screen.getByRole('button', { name: '내 공간 관리' }));
            expect(navigate).toHaveBeenCalledWith('/my-stores', accountEntry);
            await userEvent.click(screen.getByRole('button', { name: '무료 공간 등록' }));
            expect(navigate).toHaveBeenCalledWith('/store/register', accountEntry);
        } else {
            await userEvent.click(stores);
            expect(navigate).toHaveBeenCalledWith('/my-stores', accountEntry);
        }
    });

    it.each(['BUSINESS', 'ADMIN'])('puts one divider before the first management link for %s', role => {
        authState.user = { ...authState.user, role };
        render(<HeaderAccountMenu />);
        const business = screen.getByRole('button', { name: '사업자 패널' });
        const first = role === 'ADMIN' ? screen.getByRole('button', { name: '관리자 패널' }) : business;
        expect(first.previousElementSibling.tagName).toBe('HR');
        if (role === 'ADMIN') expect(business.previousElementSibling).toBe(first);
    });

    it('shows a free administrator icon only when returned by the server', () => {
        authState.user = { ...authState.user, role: 'ADMIN' };
        planQuery.mockReturnValue({ data: { pro: false, badges: { administrator: true } } });
        const { rerender } = render(<HeaderAccountMenu />);
        expect(screen.getByRole('img', { name: '시스템 관리자' })).toBeInTheDocument();
        expect(screen.queryByRole('img', { name: '프로' })).toBeNull();
        planQuery.mockReturnValue({ data: { pro: false, badges: null } });
        rerender(<HeaderAccountMenu />);
        expect(screen.queryByRole('img', { name: '시스템 관리자' })).toBeNull();
    });
});
