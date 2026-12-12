import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import AdminAnnouncementComposer from './AdminAnnouncementComposer';
import useAuthStore from '../../store/useAuthStore';
import { chatService } from '../../services';

const notifications = vi.hoisted(() => ({ confirm: vi.fn(), message: { success: vi.fn() } }));
vi.mock('../../hooks/useMessage', () => ({ default: () => notifications }));
vi.mock('../../services', () => ({ chatService: {
    getAnnouncementAudience: vi.fn(),
    publishAnnouncement: vi.fn(),
} }));

let client;
let original;
beforeEach(() => {
    original = useAuthStore.getState();
    useAuthStore.setState({ user: { id: 8, role: 'ADMIN' }, isLoggedIn: true });
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    chatService.getAnnouncementAudience.mockImplementation(async audience => ({
        enabled: true, audience, recipients: audience === 'SELF' ? 1 : 4,
    }));
    notifications.confirm.mockReturnValue({ destroy: vi.fn() });
});
afterEach(() => {
    cleanup();
    client.clear();
    useAuthStore.setState(original, true);
    vi.resetAllMocks();
});

async function compose() {
    const view = render(<QueryClientProvider client={client}><MemoryRouter>
        <AdminAnnouncementComposer />
    </MemoryRouter></QueryClientProvider>);
    await screen.findByRole('radiogroup', { name: '공지 발송 대상' });
    expect(screen.getByRole('radio', { name: '나에게만 테스트' })).toHaveAttribute('aria-checked', 'true');
    fireEvent.change(screen.getByLabelText('공지 내용'), { target: { value: '합성 공지' } });
    return view;
}

async function review(attempt) {
    fireEvent.click(screen.getByRole('button', { name: '발송 대상 확인' }));
    await waitFor(() => expect(notifications.confirm).toHaveBeenCalledTimes(attempt));
    return notifications.confirm.mock.calls[attempt - 1][0];
}

it('전체 발송은 대상을 다시 확인한 후 한 번만 요청하고 응답이 불명확하면 같은 키를 사용해요', async () => {
    await compose();
    fireEvent.click(screen.getByRole('radio', { name: '전체 회원' }));
    chatService.publishAnnouncement.mockRejectedValueOnce(new Error('응답 없음')).mockResolvedValueOnce({ id: 21, recipients: 4 });
    const first = await review(1);
    expect(first.title).toBe('전체 공지를 보낼까요?');
    expect(chatService.publishAnnouncement).not.toHaveBeenCalled();
    await act(async () => {
        await Promise.all([first.onOk(), first.onOk()]);
        first.afterClose();
    });
    expect(chatService.publishAnnouncement).toHaveBeenCalledTimes(1);
    const form = chatService.publishAnnouncement.mock.calls[0][0];
    expect(form.get('audience')).toBe('ALL_MEMBERS');
    expect(form.get('expectedRecipients')).toBe('4');
    expect(form.get('content')).toBe('합성 공지');
    const retry = await review(2);
    await act(async () => { await retry.onOk(); retry.afterClose(); });
    expect(chatService.publishAnnouncement.mock.calls[1][0].get('requestId')).toBe(form.get('requestId'));
    expect(screen.getByRole('radio', { name: '나에게만 테스트' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByLabelText('공지 내용')).toHaveValue('');
});

it('확인 전에 화면을 나가면 이전 작성자의 공지를 보내지 않아요', async () => {
    const view = await compose();
    const dialog = await review(1);
    view.unmount();
    await dialog.onOk();
    expect(chatService.publishAnnouncement).not.toHaveBeenCalled();
});
