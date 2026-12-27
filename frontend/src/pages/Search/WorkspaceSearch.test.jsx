import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route, useLocation, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import api from '../../api/axios';
import useAuthStore from '../../store/useAuthStore';
import { readRecentSearches, recentSearchOwner, clearRecentSearches } from '../../utils/recentSearches';
import { normalizeWorkspaceResponse } from '../../utils/workspaceSearch';
import { saveWorkspaceHandoff, workspaceHandoff } from '../../utils/workspaceHandoff';
import { businessTabSearch } from '../business/businessTabQuery';
import { adminTabSearch } from '../admin/adminTabQuery';
import useQueryParamsState from '../../hooks/useQueryParamState';
import SearchPage from './index';

vi.mock('../../api/axios', () => ({ default: { get: vi.fn(), post: vi.fn() } }));
const motion = vi.hoisted(() => ({ reduced: true }));
vi.mock('../../hooks/useReducedMotion', () => ({ default: () => motion.reduced }));
vi.mock('../../hooks/useDocumentTitle', () => ({ default: () => {} }));

const mail = ['receivedMail', 'sentMail', 'adminInquiries'];
const admin = [...mail, 'adminMembers', 'adminStores', 'adminReservations', 'verifications', 'adminAds'];
const business = ['ownerReservations', 'customers', 'noShows', 'noShowMembers', 'ownerWaiting', 'ownerAds'];
const received = { type: 'receivedMail', id: 41, title: '받은 메일 #41', description: '2026.12.22 15:00',
    path: '/admin?tab=mailbox&mailFolder=received' };
const customer = { type: 'customers', id: 23, title: '테스트 가게', description: '고객 관리',
    path: '/business?tab=customers&customerStore=23' };
const response = (keyword, keys, item) => ({ keyword, groups: keys.map(key => ({
    key, hasMore: false, items: item?.type === key ? [item] : [],
})) });
const original = useAuthStore.getState();
const login = (role, id = 3, revision = 6) => useAuthStore.setState({ user: { role, id, termsAgreed: true },
    isLoggedIn: true, authRestoring: false, isLoggingOut: false, sessionRevision: revision });
let client;

function Panel() {
    const [values, set] = useQueryParamsState({ customerSearch: '', search: '' }, { privateKeys: ['customerSearch', 'search'] });
    const navigate = useNavigate();
    return <>
        <output aria-label="인계">{values.search || values.customerSearch || '비어 있음'}</output>
        <button onClick={() => set({ customerSearch: '', search: '' })}>비우기</button>
        <button onClick={() => navigate(-1)}>검색 복귀</button>
    </>;
}
function Address() {
    const location = useLocation();
    return <output aria-label="주소">{JSON.stringify([location.pathname, location.search, location.state])}</output>;
}
function setup(role) {
    login(role);
    const user = userEvent.setup();
    render(<MemoryRouter initialEntries={['/search']}>
        <QueryClientProvider client={client}>
            <Routes>
                <Route path="/search" element={<SearchPage />} />
                <Route path="/admin" element={<Panel />} />
                <Route path="/business" element={<Panel />} />
            </Routes><Address />
        </QueryClientProvider>
    </MemoryRouter>);
    return user;
}
const field = () => screen.getByRole('searchbox');
const address = () => screen.getByLabelText('주소').textContent;
beforeEach(() => {
    motion.reduced = true;
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    clearRecentSearches();
    vi.clearAllMocks();
    api.get.mockImplementation(async (url, { params }) => response(params.keyword, url.endsWith('/me')
        ? ['reservations', 'waiting', 'messages'] : ['stores', 'benefits', 'feed']));
    window.scrollTo = vi.fn();
});
afterEach(() => { client.clear(); useAuthStore.setState(original); clearRecentSearches(); });

it('adds admin mail to plain confirmed searches and discards results immediately on role loss', async () => {
    const match = { ...received, title: 'AWS 예약 안내', description: '#41 · 2026.12.22 15:00' };
    api.post.mockResolvedValue(response('aws', [...admin, ...business], match));
    const user = setup('ADMIN');
    await user.type(field(), 'aws');
    expect(api.post).not.toHaveBeenCalled();
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('link', { name: /AWS 예약 안내/ })).toHaveAttribute('href', received.path);
    expect(screen.getByText(match.description)).toBeVisible();
    expect(api.post).toHaveBeenCalledExactlyOnceWith('/api/search/workspace', { keyword: 'aws', scope: 'all' }, expect.anything());
    expect(api.get).toHaveBeenCalledTimes(2);
    act(() => login('USER'));
    expect(screen.queryByText(match.title)).not.toBeInTheDocument();
    expect(client.getQueryCache().findAll({ queryKey: ['unified-search', 'workspace'] })).toHaveLength(0);
});

it.each([['ADMIN', '메일', 'mail', mail, received], ['BUSINESS', '사업자', 'business', business, customer]])(
    'keeps %s explicit terms off other queries, history and URLs, and restores on Back', async (role, prefix, scope, keys, target) => {
        api.post.mockResolvedValue(response('aws', keys, target));
        const user = setup(role);
        expect(screen.queryByText(/업무 자료만 찾고|관리자 가게명|사업자 가게명/)).not.toBeInTheDocument();
        await user.type(field(), prefix + ' aws{Enter}');
        const link = await screen.findByText(target.title);
        expect(api.get).not.toHaveBeenCalled();
        expect(api.post).toHaveBeenCalledWith('/api/search/workspace', { keyword: 'aws', scope }, expect.anything());
        expect(address()).not.toContain('aws');
        await user.click(link);
        expect(await screen.findByLabelText('인계')).toHaveTextContent('aws');
        expect(address()).not.toContain('aws');
        expect(readRecentSearches(recentSearchOwner(useAuthStore.getState().user))).toEqual([]);
        await user.click(screen.getByRole('button', { name: '비우기' }));
        expect(screen.getByLabelText('인계')).toHaveTextContent('비어 있음');
        await user.click(screen.getByRole('button', { name: '검색 복귀' }));
        await screen.findByText(target.title);
        expect(field()).toHaveValue(prefix + ' aws');
        expect(address()).not.toContain('aws');
    });

it.each(['USER', 'BUSINESS'])('does not query mail from a %s account', async role => {
    const user = setup(role);
    await user.type(field(), '메일 aws{Enter}');
    await waitFor(() => expect(screen.getByLabelText('통합 검색 결과')).toBeInTheDocument());
    expect(api.post).not.toHaveBeenCalled();
    if (role === 'BUSINESS') {
        expect(api.get).not.toHaveBeenCalled();
        expect(screen.getByText('이 검색 범위에 접근할 수 없어요.')).toBeVisible();
    }
});

it('aborts a pending request on account change and ignores the previous response', async () => {
    let resolve;
    api.post.mockReturnValueOnce(new Promise(done => { resolve = done; }));
    const user = setup('ADMIN');
    await user.type(field(), '메일 aws{Enter}');
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
    const signal = api.post.mock.calls[0][2].signal;
    act(() => login('USER', 8, 7));
    expect(signal.aborted).toBe(true);
    await act(async () => resolve(response('aws', mail, received)));
    expect(screen.queryByText(received.title)).not.toBeInTheDocument();
    expect(api.get).not.toHaveBeenCalled();
});

it.each([{ isLoggingOut: true }, { authRestoring: true }, { user: { id: 3, role: 'ADMIN', termsAgreed: false } }])(
    'clears private input and never resends it to public search on lost access (%o)', async patch => {
        api.post.mockResolvedValue(response('aws', mail, received));
        const user = setup('ADMIN');
        await user.type(field(), '메일 aws{Enter}');
        await screen.findByText(received.title);
        act(() => useAuthStore.setState(patch));
        expect(field()).toHaveValue('');
        expect(screen.queryByText(received.title)).not.toBeInTheDocument();
        expect(api.get).not.toHaveBeenCalled();
        expect(client.getQueryCache().findAll({ queryKey: ['unified-search', 'workspace'] })).toHaveLength(0);
    });

it('restores the input if a role change cancels a selection during exit motion', async () => {
    motion.reduced = false;
    api.post.mockResolvedValue(response('aws', mail, received));
    const user = setup('ADMIN');
    await user.type(field(), '메일 aws{Enter}');
    const link = await screen.findByText(received.title);
    const page = field().closest('.reserve-search-page');
    await user.click(link);
    expect(page).toHaveAttribute('inert');
    act(() => login('USER', 5, 7));
    await waitFor(() => expect(page).not.toHaveAttribute('inert'));
    expect(field()).toHaveFocus();
    expect(field()).toHaveValue('');
    expect(address()).not.toContain('/admin');
    expect(api.get).not.toHaveBeenCalled();
});

it('rejects unexpected groups, forged paths, scope changes and data attached to an error', () => {
    expect(() => normalizeWorkspaceResponse(response('aws', mail, received), 'aws', 'BUSINESS', 'all')).toThrow();
    expect(() => normalizeWorkspaceResponse(response('aws', mail, received), 'different', 'ADMIN', 'mail')).toThrow();
    const normalize = data => normalizeWorkspaceResponse(data, 'aws', 'BUSINESS', 'business').groups[1];
    for (const path of ['/admin?tab=members', 'https://outside.invalid', customer.path + '&customerStore=1', customer.path + '4']) {
        expect(normalize(response('aws', business, { ...customer, path })).items).toEqual([]);
    }
    const data = response('aws', business, customer);
    data.groups[1].error = { status: 503 };
    expect(normalize(data)).toMatchObject({ items: [], error: { status: 503 } });
});

it('retains only the selected workspace and current session through tab URL normalization', () => {
    const routes = {
        receivedMail: 'mailbox&mailFolder=received', sentMail: 'mailbox&mailFolder=sent', adminInquiries: 'inquiries',
        adminMembers: 'members', adminStores: 'stores-admin', adminReservations: 'reservations', verifications: 'all', adminAds: 'ads',
        ownerReservations: 'reservations&reservationStore=23', customers: 'customers&customerStore=23',
        noShows: 'no-show&noShowStore=23&noShowStatus=NO_SHOW', noShowMembers: 'no-show&noShowSection=members&noShowMemberStore=23',
        ownerWaiting: 'waiting&waitingStore=23&waitingStatus=all', ownerAds: 'ads&advertisementStore=23',
    };
    const term = 'sample-only';
    for (const [type, route] of Object.entries(routes)) {
        const managing = admin.includes(type);
        const role = managing ? 'ADMIN' : 'BUSINESS';
        const pathname = managing ? '/admin' : '/business';
        const path = pathname + '?tab=' + route;
        const raw = response(term, managing ? admin : business, { ...customer, type, path });
        const scope = managing ? 'admin' : 'business';
        const group = normalizeWorkspaceResponse(raw, term, role, scope).groups.find(group => group.key === type);
        const item = group.items[0].workspace;
        login(role);
        const token = saveWorkspaceHandoff({ ownerId: 3, revision: 6, role, term }, path, item, term);
        const normalize = managing ? adminTabSearch : businessTabSearch;
        const search = '?' + normalize('?tab=' + route, route.split('&')[0]);
        const location = { pathname, search, state: { workspaceSearch: token } };
        expect(workspaceHandoff(location)).toMatchObject({ term, item: { key: type, id: 23 } });
        expect(JSON.stringify(location)).not.toContain(term);
        expect(workspaceHandoff({ ...location, search: search + '&tab=members' })).toBeNull();
        expect(workspaceHandoff({ ...location, state: {} })).toBeNull();
        login(role, 3, 7);
        expect(workspaceHandoff(location)).toBeNull();
        login(role);
        expect(workspaceHandoff(location)).toBeNull();
    }
});
