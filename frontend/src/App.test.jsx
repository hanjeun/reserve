import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { StrictMode } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { Link } from 'react-router-dom';
import App from './App';

// 앱 셸을 실제 라우터(BrowserRouter)로 띄우되, 네트워크·무거운 레이아웃은 가볍게 바꾼다.
// 확인하려는 것은 "라우트 표 + 오류 경계 + SEO 관문"의 연결이다.
const { authState, pageState } = vi.hoisted(() => ({
    authState: { user: null, isLoggedIn: false, sessionRevision: 0, initializeAuth: async () => {},
        browserRegistrationReference: null, clearBrowserRegistration: vi.fn() },
    pageState: { termsThrows: false, pendingHome: null },
}));
vi.mock('./store/useAuthStore', () => ({
    default: Object.assign((selector) => (selector ? selector(authState) : authState), {
        getState: () => authState,
        subscribe: () => () => {},
    }),
}));
vi.mock('./components/layout/Header', () => ({
    default: () => <header><Link to="/somewhere-else">다른 곳으로</Link></header>,
    HeaderPlaceholder: () => <div aria-hidden="true" data-testid="site-header-placeholder" />,
}));
vi.mock('./components/layout/Footer', () => ({ default: () => <footer>푸터</footer> }));
vi.mock('./components/layout/OfflineBanner', () => ({ default: () => null }));
vi.mock('./components/chat/MessengerShell', () => ({ default: () => null }));
vi.mock('./components/layout/DiscoverySwipe', () => ({ default: () => null }));
vi.mock('./pages/Home', () => ({
    default: () => {
        if (pageState.pendingHome) throw pageState.pendingHome;
        return <h1>홈 본문</h1>;
    },
}));
vi.mock('./pages/member/MessagesPage', () => ({ default: () => <h1>메시지 화면</h1> }));
vi.mock('./pages/auth/Login', () => ({ default: () => <h1>로그인 화면</h1> }));
vi.mock('./pages/legal/Terms', () => ({
    default: () => {
        if (pageState.termsThrows) throw new Error('terms render failed');
        return <h1>서비스 이용약관</h1>;
    },
}));

const renderAt = (path) => {
    window.history.replaceState(null, '', path);
    render(<App />);
};

describe('app route table fallbacks', () => {
    // 지연 모듈 변환 시간과 분리해 실제 페이지의 라우트 연결을 확인한다.
    beforeAll(() => Promise.all([
        import('./pages/NotFound'), import('./pages/legal/UserGuide'), import('./pages/legal/BusinessGuide'),
        import('./pages/legal/CommonGuide'), import('./pages/legal/OperationGuide'),
        import('./pages/member/MessagesPage'), import('./pages/auth/Login'),
    ]));
    beforeEach(() => {
        document.head.innerHTML = `
            <title>RESERVE | 예약이 필요한 순간</title>
            <meta name="robots" content="index, follow" />
            <meta property="og:url" content="https://reserve.it.kr" />
            <link rel="canonical" href="https://reserve.it.kr" />
        `;
        pageState.termsThrows = false;
        authState.user = null;
        authState.isLoggedIn = false;
        authState.initializeAuth = async () => {};
        authState.browserRegistrationReference = null;
        authState.clearBrowserRegistration.mockReset();
        vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    });
    afterEach(() => { vi.restoreAllMocks(); });

    it('모바일 홈의 코드가 도착한 뒤에만 첫 경로를 기록하고 옆 탭 미리 읽기를 예약해요', async () => {
        const idle = vi.fn(() => 13);
        const cancel = vi.fn();
        const marks = [];
        const clock = Object.create(performance);
        Object.defineProperties(clock, {
            now: { value: performance.now.bind(performance) },
            getEntriesByName: { value: name => marks.filter(item => item === name) },
            mark: { value: name => { if (name.startsWith('reserve.')) marks.push(name); } },
        });
        vi.stubGlobal('performance', clock);
        vi.stubGlobal('innerWidth', 402);
        vi.stubGlobal('requestIdleCallback', idle);
        vi.stubGlobal('cancelIdleCallback', cancel);
        let finishHome;
        pageState.pendingHome = new Promise(resolve => { finishHome = resolve; });
        try {
            window.history.replaceState(null, '', '/');
            const { unmount } = render(<App />);
            await screen.findByText('푸터');
            expect(idle).not.toHaveBeenCalled();
            expect(marks).toEqual(['reserve.session.start', 'reserve.session.end']);
            await act(async () => { pageState.pendingHome = null; finishHome(); });
            await screen.findByRole('heading', { name: '홈 본문' });
            expect(marks).toEqual(['reserve.session.start', 'reserve.session.end', 'reserve.route.commit']);
            expect(idle).toHaveBeenCalledOnce();
            unmount();
            expect(cancel).toHaveBeenCalledWith(13);
        } finally {
            pageState.pendingHome = null;
            vi.unstubAllGlobals();
        }
    });

    it.each(['/', '/stores', '/waiting', '/benefits', '/feed'])('keeps discovery tabs in the boot shell for filtered %s', path => {
        authState.initializeAuth = () => new Promise(() => {});
        renderAt(path + '?keyword=' + encodeURIComponent('공방') + '&page=2');
        expect(screen.getByRole('navigation', { name: '서비스 탐색' })).toBeVisible();
    });

    it.each(['/store/3', '/benefits/3', '/feed/posts/3', '/business', '/admin', '/drafts', '/search'])('does not promote detail or workspace search %s to a discovery tab', path => {
        authState.initializeAuth = () => new Promise(() => {});
        renderAt(path + '?keyword=' + encodeURIComponent('공방'));
        expect(screen.queryByRole('navigation', { name: '서비스 탐색' })).toBeNull();
    });

    it('uses the messenger frame without a site header or footer during boot and after authentication', async () => {
        let finishAuth;
        authState.user = { id: 1, role: 'USER', termsAgreed: true };
        authState.isLoggedIn = true;
        authState.initializeAuth = () => new Promise(resolve => { finishAuth = resolve; });
        renderAt('/messages');
        expect(document.querySelector('.reserve-app-layout--messages.reserve-boot-shell')).toBeInTheDocument();
        expect(screen.queryByTestId('site-header-placeholder')).toBeNull();
        expect(document.querySelector('header, footer')).toBeNull();
        await act(async () => finishAuth());
        expect(await screen.findByRole('heading', { name: '메시지 화면' })).toBeInTheDocument();
        expect(document.querySelector('.reserve-app-layout--messages')).toBeInTheDocument();
        expect(document.querySelector('header, footer')).toBeNull();
    });

    it('drops an optional device registration on route exit and keeps the authenticated user', async () => {
        authState.user = { id: 1, role: 'USER', termsAgreed: true };
        authState.isLoggedIn = true;
        authState.browserRegistrationReference = 'a'.repeat(64);
        authState.clearBrowserRegistration.mockImplementation(() => { authState.browserRegistrationReference = null; });
        renderAt('/login');
        await screen.findByRole('heading', { name: '로그인 화면' });
        expect(authState.clearBrowserRegistration).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('link', { name: '다른 곳으로' }));
        await screen.findByRole('heading', { name: '페이지를 찾을 수 없어요' });
        expect(authState.clearBrowserRegistration).toHaveBeenCalledTimes(1);
        expect(authState.browserRegistrationReference).toBeNull();
        expect(authState.user.id).toBe(1);
    });

    it.each([
        ['/messages', '?storeId=14', '#conversation', '메시지 화면'],
        ['/drafts', '?tab=posts', '', '임시보관함'],
    ])('protects anonymous entry to %s and keeps the return address', async (path, search, hash, title) => {
        renderAt(path + search + hash);
        expect(await screen.findByRole('heading', { name: '로그인 화면' })).toBeInTheDocument();
        expect(window.location.pathname).toBe('/login');
        expect(screen.queryByRole('heading', { name: title })).toBeNull();
        expect(document.querySelector('header')).toBeInTheDocument();
        expect(screen.getByText('푸터')).toBeInTheDocument();
        expect(window.history.state.usr.from.pathname).toBe(path);
        expect(window.history.state.usr.from.search).toBe(search);
        expect(window.history.state.usr.from.hash).toBe(hash);
    });

    it.each([
        '/this-does-not-exist',
        '/,%20https://reserve.it.kr/login',
        '/store/12/unknown',
    ])('renders the not-found page with noindex for %s instead of an empty body', async (path) => {
        renderAt(path);

        expect(await screen.findByRole('heading', { level: 1, name: '페이지를 찾을 수 없어요' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: '홈으로' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: '뒤로가기' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: '새로고침' })).toBeEnabled();
        expect(screen.getByText('푸터')).toBeInTheDocument();
        expect(document.querySelector('meta[name="robots"]').getAttribute('content')).toMatch(/^noindex/);
        expect(document.title).toBe('페이지를 찾을 수 없어요 | RESERVE');
    });

    it('reloads an unknown URL only on request and ignores repeat clicks', async () => {
        const reload = vi.fn();
        window.history.replaceState(null, '', '/missing');
        vi.stubGlobal('location', { ...window.location, reload });
        try {
            render(<App />);
            const refresh = await screen.findByRole('button', { name: '새로고침' });
            expect(reload).not.toHaveBeenCalled();
            fireEvent.click(refresh);
            fireEvent.click(refresh);
            expect(reload).toHaveBeenCalledOnce();
        } finally {
            vi.unstubAllGlobals();
        }
    });

    it.each([
        ['/guide/user', '사용자 이용안내'],
        ['/guide/business', '사업자 이용안내'],
        ['/guide/common', '공통 이용안내'],
    ])('opens %s publicly with its own title and canonical', async (path, title) => {
        renderAt(path);
        expect(await screen.findByRole('navigation', { name: '이용안내' })).toBeInTheDocument();
        expect(screen.getByRole('heading', { level: 1, name: title })).toBeInTheDocument();
        expect(document.title).toBe(title + ' | RESERVE');
        expect(document.querySelector('meta[name="robots"]')).toHaveAttribute('content', 'index, follow');
        expect(document.querySelector('link[rel="canonical"]')).toHaveAttribute('href', 'https://reserve.it.kr' + path);
    });

    it('keeps the pre-rendered article and links through session recovery before the live guide takes over', async () => {
        let finishAuth;
        const restoring = new Promise(resolve => { finishAuth = resolve; });
        authState.initializeAuth = () => restoring;
        window.history.replaceState(null, '', '/guide/user/?source=landing#waiting');
        const container = document.createElement('div');
        container.id = 'root';
        container.innerHTML = '<main data-prerendered-guide="/guide/user"><div><h1>사용자 이용안내</h1><p>미리 만든 공개 본문</p></div></main>';
        const article = container.querySelector('main > div');
        document.body.append(container);
        render(<StrictMode><App /></StrictMode>, { container });
        expect(screen.getByText('미리 만든 공개 본문').parentElement).toBe(article);
        expect(container.querySelector('.reserve-route-skeleton')).toBeNull();
        expect(screen.getByRole('link', { name: '문의하기' })).toHaveAttribute('href', '/?inquiry=open');
        await act(async () => finishAuth());
        await screen.findByRole('navigation', { name: '이용안내' });
        expect(screen.queryByText('미리 만든 공개 본문')).toBeNull();
        expect(container.querySelectorAll('footer')).toHaveLength(1);
        expect(container.querySelectorAll('h1')).toHaveLength(1);
        expect(window.location.search + window.location.hash).toBe('?source=landing#waiting');
    });

    it('keeps the legacy guide public and preserves its query and fragment on redirect', async () => {
        renderAt('/operation-guide?source=legacy#policy');
        expect(await screen.findByRole('navigation', { name: '이용안내' })).toBeInTheDocument();
        expect(screen.getByRole('heading', { level: 1, name: '공통 이용안내' })).toBeInTheDocument();
        expect(window.location.pathname + window.location.search + window.location.hash).toBe('/guide/common?source=legacy#policy');
        expect(document.querySelector('link[rel="canonical"]')).toHaveAttribute('href', 'https://reserve.it.kr/guide/common');
    });

    it('keeps the header when a routed page throws, then recovers on the next address', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        pageState.termsThrows = true;
        renderAt('/terms');

        expect(await screen.findByRole('heading', { name: '문제가 생겼어요' })).toBeInTheDocument();
        expect(screen.getByRole('alert')).toBeInTheDocument();
        expect(screen.getByRole('link', { name: '다른 곳으로' })).toBeInTheDocument();
        expect(screen.getByText('푸터')).toBeInTheDocument();

        fireEvent.click(screen.getByRole('link', { name: '다른 곳으로' }));

        expect(await screen.findByRole('heading', { name: '페이지를 찾을 수 없어요' })).toBeInTheDocument();
        expect(screen.queryByRole('heading', { name: '문제가 생겼어요' })).toBeNull();
    });

    it('retries the same route after the render error is fixed', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        pageState.termsThrows = true;
        renderAt('/terms');
        expect(await screen.findByRole('heading', { name: '문제가 생겼어요' })).toBeInTheDocument();

        pageState.termsThrows = false;
        fireEvent.click(screen.getByRole('button', { name: '다시 시도' }));

        expect(await screen.findByRole('heading', { name: '서비스 이용약관' })).toBeInTheDocument();
    });
});
