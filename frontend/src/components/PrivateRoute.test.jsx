import { act, fireEvent, render, screen } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import PrivateRoute from './PrivateRoute';
import api from '../api/axios';
import useAuthStore from '../store/useAuthStore';
import { clearRedirect, pathFromLocation, peekRedirect } from '../utils/redirect';

vi.mock('../api/axios', () => ({ default: { get: vi.fn(), post: vi.fn() } }));
vi.mock('../hooks/useMessage', () => ({ default: () => ({ message: { error: vi.fn() } }) }));

function LoginDestination() {
    const location = useLocation();
    return <><h1>로그인 화면</h1><output aria-label="로그인 뒤 목적지">{pathFromLocation(location.state?.from)}</output></>;
}

beforeEach(() => {
    clearRedirect();
    api.get.mockReset();
    useAuthStore.getState().login({ id: 7, role: 'USER', termsAgreed: true });
});

afterEach(() => vi.useRealTimers());

it.each([[true, 429], [false, 503]])('세션 확인이 실패하면 비공개 주소에서 재확인한 다음에만 이동해요 (로그인 %s, 상태 %d)', async (signedIn, status) => {
    vi.useFakeTimers();
    useAuthStore.getState().logout();
    api.get.mockRejectedValueOnce({ status, retryAfterSeconds: 2 });
    await useAuthStore.getState().initializeAuth();
    const destination = '/messages?storeId=14#conversation';
    render(<MemoryRouter initialEntries={[destination]}>
        <Routes>
            <Route path="/login" element={<LoginDestination />} />
            <Route element={<PrivateRoute />}>
                <Route path="/messages" element={<h1>비공개 대화</h1>} />
            </Route>
        </Routes>
    </MemoryRouter>);
    expect(screen.getByRole('alert')).toHaveTextContent('로그인 상태를 확인하지 못했어요.');
    expect(screen.queryByRole('heading', { name: /비공개 대화|로그인 화면/ })).toBeNull();
    expect(peekRedirect()).toBeNull();
    const waiting = screen.getByRole('button', { name: '2초 후 다시 불러오기' });
    expect(waiting).toBeDisabled();
    expect(waiting).not.toHaveAttribute('aria-busy', 'true');
    fireEvent.click(waiting);
    await act(async () => vi.advanceTimersByTimeAsync(1000));
    expect(waiting).toHaveTextContent('1초 후 다시 불러오기');
    await act(async () => vi.advanceTimersByTimeAsync(1000));
    expect(api.get).toHaveBeenCalledTimes(1);
    let finish;
    api.get.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    const retry = screen.getByRole('button', { name: '다시 불러오기' });
    fireEvent.click(retry);
    fireEvent.click(retry);
    expect(api.get).toHaveBeenCalledTimes(2);
    expect(retry).toBeDisabled();
    await act(async () => finish({ member: signedIn ? { id: 7, role: 'USER', email: 'member@example.test', termsAgreed: true } : null }));
    vi.useRealTimers();
    expect(await screen.findByRole('heading', { name: signedIn ? '비공개 대화' : '로그인 화면' })).toBeInTheDocument();
    expect(peekRedirect()).toBe(signedIn ? null : destination);
});

it.each([401, 503])('보호 주소에서 재로그인하면 이전 인증의 늦은 %d 응답이 가로막지 않아요', async status => {
    useAuthStore.getState().logout();
    let fail;
    api.get.mockReturnValueOnce(new Promise((_, reject) => { fail = reject; }));
    const initial = useAuthStore.getState().initializeAuth();
    render(<MemoryRouter initialEntries={['/messages']}>
        <Routes>
            <Route path="/login" element={<LoginDestination />} />
            <Route element={<PrivateRoute />}>
                <Route path="/messages" element={<h1>비공개 대화</h1>} />
            </Route>
        </Routes>
    </MemoryRouter>);
    expect(screen.queryByRole('heading', { name: /비공개 대화|로그인 화면/ })).toBeNull();
    expect(peekRedirect()).toBeNull();
    act(() => useAuthStore.getState().login({ id: 8, role: 'USER', termsAgreed: true }));
    expect(screen.getByRole('heading', { name: '비공개 대화' })).toBeInTheDocument();
    await act(async () => { fail({ status, retryAfterSeconds: 30 }); await initial; });
    expect(screen.getByRole('heading', { name: '비공개 대화' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(peekRedirect()).toBeNull();
    expect(api.get).toHaveBeenCalledTimes(1);
});

it.each([
    ['#request=10000000-0000-4000-8000-000000000001&ignored=extra', '/qr/approve#request=10000000-0000-4000-8000-000000000001'],
    ['#request=malformed', null],
])('preserves only a valid QR request while collecting terms %s', async (hash, destination) => {
    useAuthStore.getState().login({ id: 7, role: 'USER', termsAgreed: false });
    render(<MemoryRouter initialEntries={['/qr/approve' + hash]}>
        <Routes>
            <Route path="/signup/social" element={<h1>약관 동의</h1>} />
            <Route element={<PrivateRoute />}>
                <Route path="/qr/approve" element={<h1>승인</h1>} />
            </Route>
        </Routes>
    </MemoryRouter>);
    expect(await screen.findByRole('heading', { name: '약관 동의' })).toBeInTheDocument();
    expect(peekRedirect()).toBe(destination);
});

it.each(['/messages?storeId=14#conversation', '/my-reservations'])('opens login after completed logout and preserves the requested destination: %s', async destination => {
    render(<MemoryRouter initialEntries={['/feed/posts/3']}>
        <Routes>
            <Route path="/feed/posts/3" element={<Link to={destination}>문의하기</Link>} />
            <Route path="/" element={<h1>홈</h1>} />
            <Route path="/login" element={<LoginDestination />} />
            <Route element={<PrivateRoute />}>
                <Route path="/messages" element={<h1>비공개 대화</h1>} />
                <Route path="/my-reservations" element={<h1>비공개 예약</h1>} />
            </Route>
        </Routes>
    </MemoryRouter>);
    act(() => {
        useAuthStore.getState().setLoggingOut(true);
        useAuthStore.getState().logout();
    });
    fireEvent.click(screen.getByRole('link', { name: '문의하기' }));
    expect(await screen.findByRole('heading', { name: '로그인 화면' })).toBeInTheDocument();
    expect(screen.getByLabelText('로그인 뒤 목적지')).toHaveTextContent(destination);
    expect(peekRedirect()).toBe(destination);
    expect(screen.queryByRole('heading', { name: /비공개/ })).not.toBeInTheDocument();
});
