import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import api from '../../api/axios';
import useAuthStore from '../../store/useAuthStore';
import ChatParticipantProfile from './ChatParticipantProfile';

vi.mock('../../api/axios', () => ({ default: { get: vi.fn() } }));

const initialAuth = useAuthStore.getInitialState();
afterEach(() => {
    useAuthStore.setState(initialAuth, true);
    vi.resetAllMocks();
});

function renderProfile() {
    useAuthStore.setState({ isLoggedIn: true, user: { id: 8, role: 'BUSINESS' }, sessionRevision: 1 });
    const client = new QueryClient();
    const { unmount } = render(<QueryClientProvider client={client}>
        <MemoryRouter initialEntries={['/profile/chat/77']}>
            <Routes><Route path="/profile/chat/:roomId" element={<ChatParticipantProfile />} /></Routes>
        </MemoryRouter>
    </QueryClientProvider>);
    return { client, cleanup() { unmount(); client.clear(); } };
}

it('renders only the available identity from the read-only inbox and only caches profile fields', async () => {
    api.get.mockResolvedValue({ roomId: 77, type: 'STORE', viewerRole: 'OWNER', counterpartName: '예시 손님',
        messages: [{ id: 2, content: '예시 대화 본문' }] });
    const { client, cleanup } = renderProfile();
    try {
        expect(await screen.findByRole('heading', { name: '예시 손님' })).toBeInTheDocument();
        expect(screen.queryByText('예시 대화 본문')).toBeNull();
        expect(api.get).toHaveBeenCalledWith('/api/chat/store-inbox/77', expect.objectContaining({ signal: expect.anything() }));
        expect(client.getQueryData(['chat', 'participant-profile', 8, 1, 77])).toEqual({ name: '예시 손님' });
    } finally { cleanup(); }
});

it('does not display a profile when the inbox permission is denied', async () => {
    api.get.mockRejectedValue(Object.assign(new Error('권한이 없어요.'), { status: 403 }));
    const { cleanup } = renderProfile();
    try {
        expect(await screen.findByText('이 대화의 프로필을 볼 수 없어요.')).toBeInTheDocument();
        expect(screen.queryByRole('heading', { name: '예시 손님' })).toBeNull();
    } finally { cleanup(); }
});
