import { Suspense, lazy } from 'react';
import { readFileSync } from 'node:fs';
import postcss from 'postcss';
import { act, render as renderUi, screen, waitFor } from '@testing-library/react';
import { ConfigProvider, theme } from 'antd';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { storeListMeta } from '../../utils/storeListParams';
import { storeKeys } from '../../hooks/queryKeys';
import { feedKeys } from '../../hooks/feedQueries';
import useAuthStore from '../../store/useAuthStore';
import { field, fieldPx } from '../../styles/tokens';
import { ADMIN_WORKSPACE_GROUPS, BUSINESS_WORKSPACE_GROUPS } from '../../constants/workspaces';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import RouteLoadingSkeleton, { RouteSkeletonPreview } from './RouteLoadingSkeleton';
import { getRouteSkeletonKind } from './routeSkeletonKind';
import { preloadRouteSkeletons } from './routeSkeletonLoader';
import RouteSkeletonPages from './RouteSkeletonPages';
import DiscoveryRouteSkeleton from './DiscoveryRouteSkeleton';
import { StoreListRouteSkeleton } from './DiscoveryListRouteSkeletons';
import { createLoadingPresentation, LoadingPresentationContext } from './loadingPresentation';

const routes = {
    '/': 'discovery', '/search': 'search', '/benefits': 'benefits', '/benefits/1': 'benefit-detail', '/waiting': 'waiting', '/feed': 'feed',
    '/feed/posts/1': 'feed-detail', '/feed/u/author': 'feed-author', '/profile/author': 'feed-author',
    '/login': 'auth', '/signup': 'auth', '/forgot-password': 'auth', '/oauth2/callback': 'discovery', '/signup/social': 'auth',
    '/stores': 'store-list', '/store/12': 'detail', '/terms': 'legal', '/privacy': 'legal', '/content-sources': 'legal',
    '/operation-guide': 'guide', '/guide/user': 'guide', '/guide/business': 'guide', '/guide/common': 'guide',
    '/my-stores': 'cards', '/store/register': 'store-form', '/store/12/edit': 'store-form', '/business': 'business', '/admin': 'admin',
    '/my-reservations': 'reservations', '/profile': 'feed-author', '/my-favorites': 'feed-author', '/my-activity': 'feed-author', '/payment/result': 'payment-result', '/my-page': 'my-page', '/messages': 'messages',
    '/benefits/abc': 'benefit-detail',
    // App.jsx 의 path="*" — 어떤 라우트에도 맞지 않는 주소
    '/this-does-not-exist': 'not-found', '/,%20https:/reserve.it.kr/login': 'not-found', '/store/12/unknown': 'not-found', '/benefits/1/extra': 'not-found',
};

const originalWidth = window.innerWidth;
const setWidth = width => Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
const clients = [];
const render = (ui, { initialEntries = ['/'], profile, stores } = {}) => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    client.setQueryData(feedKeys.config(), { enabled: true });
    if (profile !== undefined) client.setQueryData(feedKeys.profile(), profile);
    if (stores) {
        const key = storeKeys.list({ keyword: '비율', sort: 'recommended', domain: '', region: '', distanceKey: undefined, page: 1, size: 12 });
        client.setQueryDefaults(key, { meta: storeListMeta });
        client.setQueryData(key, { content: stores });
    }
    clients.push(client);
    return renderUi(ui, { wrapper: ({ children }) => <QueryClientProvider client={client}><MemoryRouter initialEntries={initialEntries}>{children}</MemoryRouter></QueryClientProvider> });
};

describe('route chunk loading patterns', () => {
    // 페이지별 뼈대는 별도 청크다. 앱처럼 먼저 받아 두면 이후 렌더는 동기적으로 그 모양을 그린다.
    beforeAll(async () => {
        expect((await preloadRouteSkeletons())?.default).toBe(RouteSkeletonPages);
        expect((await preloadRouteSkeletons('discovery'))?.default).toBe(DiscoveryRouteSkeleton);
        expect((await preloadRouteSkeletons('store-list'))?.default).toBe(StoreListRouteSkeleton);
        const feed = await preloadRouteSkeletons('feed');
        expect(feed?.default).toBeTypeOf('function');
        expect(feed?.default).not.toBe(RouteSkeletonPages);
        expect(await preloadRouteSkeletons('feed-detail')).toBe(feed);
    });
    afterEach(() => { setWidth(originalWidth); clients.splice(0).forEach(client => client.clear()); });

    it.each(['/stores', '/waiting'])('includes the same search and refresh skeleton row on %s', pathname => {
        const { container } = render(<RouteSkeletonPreview pathname={pathname} />);
        const row = container.querySelector('.reserve-filter-toolbar-secondary');
        expect(row).not.toBeNull();
        expect(row.children).toHaveLength(2);
        expect(row.lastElementChild).toHaveClass('reserve-filter-toolbar-refresh');
        expect(row.parentElement).toHaveAttribute('aria-hidden', 'true');
        expect(container.querySelector('input,button')).toBeNull();
    });

    it.each(['', '?storeId=42'])('opens the first mobile messages skeleton once at %s', search => {
        setWidth(390);
        const presentation = createLoadingPresentation(`messages-entry:${search}`);
        const view = () => <LoadingPresentationContext.Provider value={presentation}>
            <RouteSkeletonPreview pathname="/messages" search={search} />
        </LoadingPresentationContext.Provider>;
        const first = render(view());
        const page = first.container.querySelector('.reserve-messages-route');
        expect(page).toHaveClass('is-opening');
        act(() => presentation.markSkeletonShown());
        expect(first.container.querySelector('.reserve-messages-route')).toBe(page);
        expect(page).toHaveClass('is-opening');
        first.unmount();
        const replacement = render(view());
        expect(replacement.container.querySelector('.reserve-messages-route')).not.toHaveClass('is-opening');
    });

    it('does not animate a messages skeleton on a document reload', () => {
        setWidth(390);
        const presentation = createLoadingPresentation('messages-document', { documentEntry: true });
        const { container } = render(<LoadingPresentationContext.Provider value={presentation}>
            <RouteSkeletonPreview pathname="/messages" />
        </LoadingPresentationContext.Provider>);
        expect(container.querySelector('.reserve-messages-route')).not.toHaveClass('is-opening');
    });

    it('keeps the first search skeleton entrance and does not replay it on boot replacement', () => {
        const presentation = createLoadingPresentation('search-entry');
        const view = () => <LoadingPresentationContext.Provider value={presentation}>
            <RouteSkeletonPreview pathname="/search" />
        </LoadingPresentationContext.Provider>;
        const first = render(view());
        expect(first.container.querySelector('.reserve-search-page')).toHaveClass('reserve-search-page--entering');
        act(() => presentation.markSkeletonShown());
        expect(first.container.querySelector('.reserve-search-page')).toHaveClass('reserve-search-page--entering');
        first.unmount();
        const replacement = render(view());
        expect(replacement.container.querySelector('.reserve-search-page')).not.toHaveClass('reserve-search-page--entering');
    });

    it('keeps the search skeleton still on a direct document load or refresh', () => {
        const presentation = createLoadingPresentation('document-search', { documentEntry: true });
        const { container } = render(<LoadingPresentationContext.Provider value={presentation}><RouteSkeletonPreview pathname="/search" /></LoadingPresentationContext.Provider>);
        expect(container.querySelector('.reserve-search-page')).not.toHaveClass('reserve-search-page--entering');
    });

    it('mirrors the search header, six domains and quick choices without a text input', () => {
        const { container } = render(<RouteSkeletonPreview pathname="/search" />);
        expect(container.querySelector('.reserve-search-header')).toBeInTheDocument();
        expect(container.querySelectorAll('.reserve-route-search-domain')).toHaveLength(6);
        expect(container.querySelectorAll('.reserve-search-keywords > div')).toHaveLength(6);
        expect(container.querySelector('input,button,a,form')).toBeNull();
    });

    it.each(['/waiting', '/feed'])('uses the page layout on the first boot frame at %s without starting a query', path => {
        const { container } = renderUi(<RouteSkeletonPreview pathname={path} />);
        expect(container.querySelector(path === '/feed' ? '.reserve-feed-page' : '.reserve-explore-page')).toBeInTheDocument();
        expect(container.querySelector('h1')).toBeNull();
        expect(container.querySelector('button,input,select,a')).toBeNull();
    });

    describe('내 프로필의 현재 세션 캐시', () => {
        const publicId = '00000000-0000-4000-8000-000000000041';
        const profile = { publicId, activityAccess: { comments: true, stores: true } };
        let previous;
        beforeEach(() => {
            previous = useAuthStore.getState();
            useAuthStore.setState({ user: { id: 41 }, isLoggedIn: true, isLoggingOut: false });
        });
        afterEach(() => act(() => useAuthStore.setState(previous)));

        it.each([
            ['/profile', '', '게시물'],
            ['/profile', '?tab=comments', '댓글'],
            ['/my-activity', '?tab=stores', '가게'],
            ['/my-favorites', '', '찜'],
        ])('내 프로필 골격은 %s%s의 선택 위치와 다섯 탭을 유지해요', (pathname, search, label) => {
            const { container } = render(<RouteSkeletonPreview pathname={pathname} search={search} />, { profile });
            const tabs = container.querySelector('.reserve-profile-tabs-skeleton');
            expect(tabs).toHaveAttribute('aria-hidden', 'true');
            expect([...tabs.querySelectorAll('.reserve-route-panel-tab')].map(tab => tab.textContent)).toEqual(['게시물', '댓글', '가게', '리뷰', '찜']);
            expect(tabs.querySelector('.is-active')).toHaveTextContent(label);
            expect(tabs.querySelector('button,a,[role="tab"]')).toBeNull();
        });

        it.each([
            [null, ['게시물', '리뷰', '찜']],
            [{ publicId, activityAccess: { stores: true } }, ['게시물', '가게', '리뷰', '찜']],
            [{ publicId, activityAccess: { comments: true } }, ['게시물', '댓글', '리뷰', '찜']],
        ])('응답에 맞는 자리만 남겨요 (%j)', (data, expected) => {
            const { container } = render(<RouteSkeletonPreview pathname="/profile" search="?tab=favorites" />, { profile: data });
            const tabs = container.querySelector('.reserve-profile-tabs-skeleton');
            expect([...tabs.querySelectorAll('.reserve-route-panel-tab')].map(tab => tab.textContent)).toEqual(expected);
            expect(tabs.querySelector('.is-active')).toHaveTextContent('찜');
        });

        it.each([false, true])('미확인 상태에서는 탭 개수를 추측하지 않아요 (로그아웃 중 %s)', isLoggingOut => {
            useAuthStore.setState({ isLoggingOut });
            const { container } = render(<RouteSkeletonPreview pathname="/profile" />, { profile: isLoggingOut ? profile : undefined });
            expect(container.querySelector('.reserve-profile-tabs-skeleton .reserve-skeleton-block')).toBeInTheDocument();
            expect(container.querySelector('.reserve-route-panel-tab, [role="tab"]')).toBeNull();
        });

        it('다른 사람의 프로필을 기다리는 화면에는 내 활동 탭을 표시하지 않아요', () => {
            const { container } = render(<RouteSkeletonPreview pathname="/profile/author" search="?tab=favorites" />, { profile });
            expect(container.querySelector('.reserve-profile-tabs-skeleton')).toBeNull();
        });

        it.each([
            ['comments', '.reserve-feed-comment-block', '32px'],
            ['reviews', '.reserve-review-list-row', '36px'],
        ])('프로필 %s 탭에서는 게시물 사진 대신 해당 목록의 행과 도구를 표시해요', (tab, selector, size) => {
            const { container } = render(<RouteSkeletonPreview pathname="/profile" search={`?tab=${tab}`} />, { profile });
            const rows = container.querySelectorAll(selector);
            expect(rows).toHaveLength(3);
            expect(rows[0].querySelector('.reserve-feed-post-avatar > div')).toHaveStyle({ width: size, height: size });
            expect(rows[0].querySelectorAll('.reserve-icon-tool--skeleton')).toHaveLength(2);
            expect(container.querySelector('.reserve-feed-gallery, button, input, a')).toBeNull();
        });

        it('현재 프로필에 없는 탭을 요청하면 선택된 게시물 탭과 본문 골격을 맞춰요', () => {
            const { container } = render(<RouteSkeletonPreview pathname="/profile" search="?tab=comments" />, { profile: null });
            expect(container.querySelector('.reserve-route-panel-tab.is-active')).toHaveTextContent('게시물');
            expect(container.querySelector('.reserve-feed-comment-block')).toBeNull();
            expect(container.querySelector('.reserve-feed-skeleton .reserve-feed-gallery')).toBeInTheDocument();
        });
    });

    it('mirrors profile, account editing, login security and app settings cards', () => {
        const { container } = render(<RouteSkeletonPreview pathname="/my-page" />);
        expect(container.querySelector('.reserve-page-container')).toHaveStyle({ maxWidth: '1000px', padding: '48px 24px 80px' });
        expect(container.querySelectorAll('.reserve-my-page-skeleton-card')).toHaveLength(5);
        expect(screen.getByText('로그인 및 보안')).toBeInTheDocument();
        expect(container.querySelector('.reserve-my-page-skeleton-grid')).toHaveStyle({ flexDirection: 'row' });
        expect(container.querySelector('input,button,a')).toBeNull();
    });
    it.each([
        ['USER', 5, false],
        ['BUSINESS', 5, true],
        ['ADMIN', 4, true],
    ])('keeps the selected settings panel and the account-specific controls together for %s', (role, count, canSaveDrafts) => {
        const previous = useAuthStore.getState().user;
        useAuthStore.setState({ user: { role } });
        try {
            const { container } = render(<RouteSkeletonPreview pathname="/my-page" search="?tab=settings" />);
            const panel = container.querySelector('.reserve-my-page-skeleton-card:has(.reserve-route-panel-tabs)');
            expect(panel.querySelectorAll('.reserve-route-panel-tab')).toHaveLength(count);
            expect(panel.querySelector('.reserve-route-panel-tab.is-active')).toHaveTextContent('설정');
            expect(panel).toHaveTextContent('예약 알림 메일');
            expect(panel).toHaveTextContent('이메일 마케팅 수신');
            expect(panel.textContent.includes('가게 자동 임시저장')).toBe(canSaveDrafts);
            expect(container.querySelectorAll('.reserve-my-page-skeleton-card')).toHaveLength(5);
            expect(screen.getByText('요금제 관리')).toBeInTheDocument();
            expect(screen.getByText('모달 등장 효과')).toBeInTheDocument();
            expect(container.querySelector('input,button,a')).toBeNull();
        } finally {
            act(() => useAuthStore.setState({ user: previous }));
        }
    });
    it('places the mobile security skeleton after all settings without adding a duplicate card', () => {
        setWidth(390);
        const { container } = render(<RouteSkeletonPreview pathname="/my-page" />);
        const cards = container.querySelectorAll('.reserve-my-page-skeleton-card');
        expect(cards).toHaveLength(5);
        expect(cards[cards.length - 1]).toContainElement(screen.getByText('로그인 및 보안'));
        expect(container.querySelector('.reserve-my-page-skeleton-grid')).toHaveStyle({ flexDirection: 'column' });
        expect(container.querySelector('input,button,a')).toBeNull();
        for (const width of [768, 767, 320]) {
            setWidth(width);
            act(() => { window.dispatchEvent(new Event('resize')); });
            expect(container.querySelector('.reserve-my-page-skeleton-grid')).toHaveStyle({ flexDirection: width >= 768 ? 'row' : 'column' });
        }
    });
    it.each([
        ['/account-recovery', '', '잠긴 계정 복구'],
        ['/account-recovery', '?type=withdrawn', '탈퇴한 계정'],
        ['/withdrawal-recovery', '', '탈퇴 자료 복구'],
        ['/qr/check-in', '', '방문 체크인'],
        ['/qr/approve', '', '다른 기기 로그인 승인'],
        ['/reservation-notice/42', '', '예약 안내'],
    ])('uses the destination layout for %s%s before the page module arrives', (pathname, search, heading) => {
        const { container } = render(<RouteSkeletonPreview pathname={pathname} search={search} />);
        expect(container.querySelector('.reserve-page-title')).toHaveTextContent(heading);
        expect(container.querySelectorAll('.reserve-skeleton-block').length).toBeGreaterThan(2);
        expect(container.querySelector('.reserve-route-skeleton--not-found, input, button, a')).toBeNull();
    });

    it.each(Object.entries(routes))('covers %s without mounting interactive controls', (path, kind) => {
        expect(getRouteSkeletonKind(path)).toBe(kind);
        const { container } = render(<RouteSkeletonPreview pathname={path} />);
        expect(screen.getByRole('status', { name: '화면을 불러오는 중' })).toHaveAttribute('aria-busy', 'true');
        expect(container.querySelector('button,input,select,a,textarea')).toBeNull();
    });

    it.each(['list', 'cards'])('탐색 %s 골격은 일치하는 검색 결과의 사진 비율과 개수만 사용해요', view => {
        const stores = [
            { mainImageUrl: '/a', mainImageWidth: 1200, mainImageHeight: 600 },
            { mainImageUrl: '/b', mainImageWidth: 600, mainImageHeight: 1200 },
            { mainImageUrl: '/c', mainImageWidth: 0, mainImageHeight: 50 },
            { mainImageUrl: '/d', mainImageWidth: 300, mainImageHeight: 150, squareListImage: true },
        ];
        const preview = page => <RouteSkeletonPreview pathname="/stores" search={`?view=${view}&region=all&keyword=비율&page=${page}`} />;
        const { container, rerender } = render(preview(2), { stores });
        const images = () => [...container.querySelectorAll(view === 'list' ? '.reserve-store-list-row-image > div'
            : '.rsv-store-grid > div > div > .reserve-skeleton-block')];
        expect(images()).toHaveLength(4);
        if (view === 'list') {
            expect(images()[0].style.height).toContain('50%');
            expect(images()[1].style.width).toContain('50%');
            expect(images()[2].style.height).toBe('100%');
            expect(images()[3].style.height).toBe('100%');
        } else {
            expect(images().map(image => image.style.aspectRatio)).toEqual(['2 / 1', '0.5 / 1', '1 / 1', '2 / 1']);
        }
        expect(container.querySelector('img, button, a')).toBeNull();
        rerender(preview(1));
        expect(images()).toHaveLength(12);
    });

    it.each([
        ['', '.rsv-store-grid > div'],
        ['?view=cards', '.rsv-store-grid > div'],
        ['?view=list', '.reserve-store-list-row-skeleton'],
    ])('keeps the /stores chunk and data loading at 12 placeholders for %s', (search, selector) => {
        const { container } = render(<RouteSkeletonPreview pathname="/stores" search={search} />);
        expect(container.querySelector('.reserve-explore-filters')).toBeInTheDocument();
        expect(container.querySelectorAll(selector)).toHaveLength(12);
        expect(container.querySelector('button, a, img')).toBeNull();
        if (search !== '?view=list') {
            const info = container.querySelector('.reserve-store-card-skeleton-info');
            expect(Array.from(info.children, child => child.className)).toEqual([
                'reserve-store-card-title-line reserve-store-card-skeleton-title-line',
                'reserve-store-card-skeleton-identity',
                'reserve-store-card-skeleton-rating',
            ]);
        }
    });

    it.each([
        ['list', '.reserve-draft-row'],
        ['cards', '.reserve-draft-list--cards > div'],
    ])('loads draft placeholders in the requested %s view', (view, selector) => {
        const { container } = render(<RouteSkeletonPreview pathname="/drafts" search={`?view=${view}`} />);
        expect(container.querySelectorAll(selector)).toHaveLength(3);
    });

    it('mirrors the full home structure while its route chunk loads', () => {
        const { container } = render(<RouteSkeletonPreview pathname="/" />);
        const home = container.querySelector('.reserve-discovery-home');
        // 실제 홈과 같은 순서: 지역 줄 → 배너 → 바로가기(서비스 6 + 빠른 메뉴 4) → 추천. 홈에 없는 공지 줄은 없다.
        expect(Array.from(home.children, child => child.className)).toEqual([
            'reserve-discovery-location',
            'reserve-discovery-featured',
            'reserve-discovery-shortcuts',
            'reserve-discovery-recommended',
        ]);
        expect(container.querySelectorAll('.reserve-discovery-shortcut-group--services .reserve-discovery-shortcut')).toHaveLength(6);
        expect(container.querySelectorAll('.reserve-discovery-shortcut-group--quick .reserve-discovery-shortcut')).toHaveLength(4);
        expect(container.querySelectorAll('.reserve-discovery-shortcut-group-title')).toHaveLength(2);
        expect(container.querySelectorAll('.reserve-discovery-store-list .reserve-store-list-row-skeleton')).toHaveLength(4);
    });

    it('lets the reservation search bone shrink and keeps the refresh in the real refresh slot', () => {
        const { container } = render(<RouteSkeletonPreview pathname="/my-reservations" />);
        const row = container.querySelector('.reserve-filter-toolbar-secondary');
        expect(row.firstElementChild).toHaveClass('reserve-list-search');
        const css = postcss.parse(readFileSync('src/styles/global/store-listing-toolbar.css', 'utf8'));
        const rule = css.nodes.find(node => node.type === 'rule' && node.selector === '.reserve-list-search');
        expect(Object.fromEntries(rule.nodes.filter(node => node.type === 'decl').map(node => [node.prop, node.value])))
            .toMatchObject({ flex: '1 1 0', 'min-width': '0', 'max-width': '480px', '--reserve-list-search-height': '44px' });
        const field = css.nodes.find(node => node.selector === '.reserve-list-search .ant-input-affix-wrapper');
        expect(field.nodes.find(node => node.prop === 'height').value).toBe('var(--reserve-list-search-height)');
        expect(row.querySelector('.reserve-list-search .reserve-skeleton-block')).toHaveStyle({ height: 'var(--reserve-list-search-height)' });
        expect(row.querySelector('.reserve-filter-toolbar-refresh > .reserve-icon-tool .reserve-skeleton-block')).toHaveStyle({ width: '32px', height: '32px', borderRadius: '10px' });
        // 골격에서도 실제 보기 도구의 44px 자리를 유지한다.
        expect(container.querySelector('.reserve-explore-filters').firstElementChild).toHaveClass('reserve-icon-tool');
    });

    it('switches between the cached home and login skeletons without keeping the previous page', () => {
        const { container, rerender } = render(<RouteSkeletonPreview pathname="/" />);
        expect(container.querySelector('.reserve-discovery-home')).toBeInTheDocument();
        rerender(<RouteSkeletonPreview pathname="/login" />);
        expect(container.querySelector('.reserve-discovery-home')).toBeNull();
        expect(container.querySelector('.reserve-page-title')).toHaveAttribute('aria-label', '로그인');
        expect(container.querySelector('.reserve-page-title').textContent.trim()).toBe('');
        rerender(<RouteSkeletonPreview pathname="/" />);
        expect(container.querySelector('.reserve-discovery-home')).toBeInTheDocument();
        expect(container.querySelector('.reserve-page-title')).toBeNull();
    });

    it('keeps reservations at the real page width, heading and selected card layout', () => {
        const { container } = render(<RouteSkeletonPreview pathname="/my-reservations" search="?view=cards" />);
        expect(container.querySelector('h2')).toHaveTextContent('내 예약 확인');
        expect(container.querySelector('.reserve-listing-heading .reserve-page-description')).toBeNull();
        expect(container.querySelector('.reserve-page-container')).toHaveStyle({ maxWidth: '1200px', padding: '40px 24px 80px' });
        expect(container.querySelectorAll('.reserve-reservation-card-skeleton')).toHaveLength(4);
    });

    it('uses the favorites masonry grid and benefit rows rather than generic document bones', () => {
        const { container, rerender } = render(<RouteSkeletonPreview pathname="/my-favorites" />);
        expect(container.querySelector('.rsv-fav-grid')).toBeInTheDocument();
        expect(container.querySelector('.rsv-store-grid')).toBeNull();
        rerender(<RouteSkeletonPreview pathname="/benefits" />);
        expect(container.querySelectorAll('.reserve-benefit-row--skeleton')).toHaveLength(6);
    });

    it('uses the same saved view as the data page while the URL has no view parameter', () => {
        sessionStorage.setItem('reserve:view-mode:/my-stores', 'list');
        const { container } = render(<RouteSkeletonPreview pathname="/my-stores" />);
        expect(container.querySelector('.reserve-listing-heading')).toHaveTextContent('내 가게 관리');
        expect(container.querySelector('.reserve-listing-heading .reserve-page-description')).toBeNull();
        expect(container.querySelectorAll('.reserve-store-list-row-skeleton')).toHaveLength(4);
        sessionStorage.removeItem('reserve:view-mode:/my-stores');
    });

    it.each([
        ['/login', '80px', '로그인', 2],
        ['/signup', '60px', '회원가입', 4],
        ['/forgot-password', '60px', '비밀번호 찾기', 1],
    ])('draws %s at the real auth frame with its own title and input count', (path, top, title, inputs) => {
        const { container } = render(<RouteSkeletonPreview pathname={path} />);
        expect(container.querySelector('.reserve-page-container')).toHaveStyle({ maxWidth: '420px', padding: `${top} 24px 80px`, minHeight: 'calc(100svh - 64px)' });
        const heading = container.querySelector('h2');
        if (path === '/forgot-password') expect(heading).toHaveTextContent(title);
        else {
            expect(heading).toHaveAttribute('aria-label', title);
            expect(heading.querySelector('svg')).toBeInTheDocument();
        }
        expect(Array.from(container.querySelectorAll('.reserve-skeleton-block')).filter(bone => bone.style.height === '54px')).toHaveLength(inputs);
    });

    it.each([
        ['/login', ['로그인 유지']],
        ['/signup', ['전체 동의하기', '서비스 이용약관', '개인정보 처리방침', '이메일 마케팅 수신']],
        ['/signup/social', ['RESERVE 서비스 이용에 모두 동의해요', '서비스 이용약관', '개인정보 처리방침', '이메일 마케팅 수신 동의']],
    ])('matches the checkboxes and labels on %s without creating actionable inputs', (path, labels) => {
        const config = { token: { borderRadius: fieldPx(field.radius) } };
        const token = theme.getDesignToken(config);
        const { container } = render(<ConfigProvider theme={config}><RouteSkeletonPreview pathname={path} /></ConfigProvider>);
        const boxes = [...container.querySelectorAll('.reserve-skeleton-block')].filter(node => node.style.borderStyle === token.lineType);
        expect(boxes).toHaveLength(labels.length);
        boxes.forEach((box, index) => {
            expect(box).toHaveStyle({ width: token.controlInteractiveSize + 'px', height: token.controlInteractiveSize + 'px',
                borderRadius: token.borderRadiusSM + 'px', borderWidth: token.lineWidth + 'px', boxSizing: 'border-box' });
            expect(box.nextElementSibling).toHaveTextContent(labels[index]);
        });
        expect(container.querySelector('input[type="checkbox"], [role="checkbox"]')).toBeNull();
    });

    it('keeps the three social login circles on the login skeleton', () => {
        const { container } = render(<RouteSkeletonPreview pathname="/login" />);
        expect(Array.from(container.querySelectorAll('.reserve-skeleton-block')).filter(bone => bone.style.width === '52px' && bone.style.borderRadius === '50%')).toHaveLength(3);
    });

    it.each([['/terms', '서비스 이용약관'], ['/privacy', '개인정보 처리방침'], ['/content-sources', '콘텐츠 출처·권리 안내']])(
        'uses the md document frame for %s', (path, title) => {
            const { container } = render(<RouteSkeletonPreview pathname={path} />);
            expect(container.querySelector('.reserve-page-container')).toHaveStyle({ maxWidth: '700px', padding: '60px 24px 80px' });
            expect(container.querySelector('h2')).toHaveTextContent(title);
        });

    it.each([
        ['/guide/user', '사용자 이용안내', 6],
        ['/guide/business', '사업자 이용안내', 8],
        ['/guide/common', '공통 이용안내', 5],
        ['/operation-guide', '공통 이용안내', 5],
    ])('uses the guide frame and section count for %s', (path, title, sections) => {
        const { container } = render(<RouteSkeletonPreview pathname={path} />);
        expect(container.querySelector('.reserve-page-container')).toHaveStyle({ maxWidth: '700px', padding: '60px 24px 80px' });
        expect(container.querySelector('h1')).toHaveTextContent(title);
        expect(container.querySelectorAll('h2')).toHaveLength(sections);
        expect(container.querySelector('header .reserve-page-description')).toBeInTheDocument();
        expect(container.querySelector('button,input,select,a,textarea')).toBeNull();
    });

    it('reuses benefit detail and shows the waiting directory frame', () => {
        const { container, rerender } = render(<RouteSkeletonPreview pathname="/benefits/3" />);
        const detail = container.querySelector('.reserve-benefits-page.reserve-benefit-detail');
        expect(detail.querySelector('.reserve-benefits-heading .reserve-benefit-byline')).toBeInTheDocument();
        expect(detail.querySelector('.reserve-benefit-detail-image')).toBeInTheDocument();
        expect(detail.querySelector('.reserve-benefit-detail-content')).toBeInTheDocument();
        expect(screen.getAllByRole('status')).toHaveLength(1);
        expect(screen.getByRole('status').tagName).toBe('OUTPUT');
        rerender(<RouteSkeletonPreview pathname="/waiting" />);
        expect(container.querySelector('.reserve-explore-page')).toHaveStyle({ paddingTop: '16px' });
        expect(container.querySelector('h1')).toBeNull();
        expect(container.querySelectorAll('.rsv-store-grid > div')).toHaveLength(4);
    });

    it('mirrors the payment verifying screen inside the 420px payment frame', () => {
        const { container } = render(<RouteSkeletonPreview pathname="/payment/result" />);
        expect(container.querySelector('.reserve-payment-result-page')).toHaveStyle({ maxWidth: '420px', padding: '56px 24px 80px' });
        expect(container.querySelector('.reserve-payment-result__content .reserve-payment-result__recovery')).toBeInTheDocument();
        expect(container.querySelector('.reserve-payment-result__hint')).toBeNull();
    });

    it.each(['mailbox', 'inquiries'])('관리자 %s 직접 진입 때 목록과 상세 골격을 함께 표시해요', tab => {
        const { container } = render(<RouteSkeletonPreview pathname="/admin" search={`?tab=${tab}&mailFolder=sent`} />);
        expect(container.querySelector('.reserve-filter-toolbar .reserve-list-search')).toBeInTheDocument();
        expect(container.querySelectorAll('.reserve-mail-list-panel .reserve-mail-row-skeleton')).toHaveLength(4);
        expect(container.querySelector('.reserve-mail-detail-panel .reserve-skeleton-block')).toBeInTheDocument();
        expect(Boolean(container.querySelector('.reserve-mail-folder-row'))).toBe(tab === 'mailbox');
        if (tab === 'mailbox') expect(container.querySelector('.reserve-segmented-btn--active')).toHaveTextContent('보낸 메일');
    });

    it('draws the admin workspace menu, search toolbar and verification table', () => {
        const { container } = render(<RouteSkeletonPreview pathname="/admin" />);
        expect(container.querySelector('h1')).toHaveTextContent('인증 대기');
        expect(container.querySelectorAll('.reserve-workspace-sider nav .reserve-workspace-menu-placeholder'))
            .toHaveLength(ADMIN_WORKSPACE_GROUPS.flatMap(group => group.items).length);
        expect(container.querySelector('.reserve-workspace-sider')).toHaveTextContent('내 가게 소식');
        expect(container.querySelector('.reserve-workspace-sider')).toHaveTextContent('신고 관리');
        expect(container.querySelector('.reserve-workspace button,.reserve-workspace a')).toBeNull();
        expect(container.querySelectorAll('.reserve-workspace-menu-group')).toHaveLength(4);
        expect(container.querySelector('.reserve-filter-toolbar')).toBeInTheDocument();
        expect(container.textContent).toContain('사업자번호');
    });

    it.each([
        ...ADMIN_WORKSPACE_GROUPS.flatMap(group => group.items.map(item => ['/admin', item.key, item.label])),
        ...BUSINESS_WORKSPACE_GROUPS.flatMap(group => group.items.map(item => ['/business', item.key, item.label])),
    ])('%s의 %s 메뉴를 바로 열면 제목과 본문 모두 골격이 있어요', (pathname, tab, label) => {
        const { container } = render(<RouteSkeletonPreview pathname={pathname} search={`?tab=${tab}`} />);
        expect(container.querySelector('.reserve-workspace-heading')).toHaveTextContent(label);
        const content = container.querySelector('.reserve-workspace-content');
        expect(content.closest('[inert]')).toHaveAttribute('aria-hidden', 'true');
        expect(content.querySelector('.reserve-skeleton-block')).toBeInTheDocument();
        expect(content.querySelector('button:not(:disabled), input:not(:disabled), a[href]')).toBeNull();
    });

    it.each([
        ['/business', 'customers', true], ['/business', 'settlements', false],
        ['/business', 'no-show&noShowSection=members', true], ['/business', 'analytics', false],
        ['/admin', 'reports', false], ['/admin', 'withdrawal-recovery', false],
        ['/admin', 'trash', false], ['/admin', 'audit-logs', false],
    ])('처음부터 필터 한 자리와 갱신 도구를 표시해요 (%s %s)', (pathname, tab, search) => {
        const { container } = render(<RouteSkeletonPreview pathname={pathname} search={`?tab=${tab}`} />);
        const toolbar = container.querySelector('.reserve-filter-toolbar');
        expect(toolbar.querySelectorAll('.reserve-filter-toolbar-controls .reserve-icon-tool--skeleton')).toHaveLength(1);
        expect(toolbar.querySelector('.reserve-filter-toolbar-refresh .reserve-icon-tool--skeleton')).toBeInTheDocument();
        expect(toolbar.querySelector('.reserve-filter-menu')).toBeNull();
        expect(Boolean(toolbar.querySelector('.reserve-list-search'))).toBe(search);
    });

    it.each(['chat-intro', 'ai-support'])('편집 대상은 선택 메뉴 자리를 보존해요 (%s)', tab => {
        const { container } = render(<RouteSkeletonPreview pathname="/business" search={`?tab=${tab}`} />);
        expect(container.querySelector('.reserve-filter-toolbar-controls .reserve-filter-menu')).toBeInTheDocument();
    });

    it('draws the partner functions including settlement and the selected reservations or statistics body', () => {
        const { container, rerender } = render(<RouteSkeletonPreview pathname="/business" />);
        expect(container.querySelector('h1')).toHaveTextContent('예약 관리');
        expect(container.querySelectorAll('.reserve-workspace-sider nav .reserve-workspace-menu-placeholder'))
            .toHaveLength(BUSINESS_WORKSPACE_GROUPS.flatMap(group => group.items).length);
        expect(container.querySelector('.reserve-workspace-sider')).toHaveTextContent('노쇼 관리');
        expect(container.querySelector('.reserve-workspace-sider')).toHaveTextContent('고객 관리');
        expect(container.querySelector('.reserve-workspace-sider')).toHaveTextContent('TEST 가상 정산');
        expect(container.querySelector('.reserve-workspace button,.reserve-workspace a')).toBeNull();
        expect(container.querySelector('.reserve-explore-filters')).toBeInTheDocument();
        // 사업자 예약 목록 뼈대(ReservationCardSkeleton): 행 5개 + 구분선 4개
        expect(container.querySelector('.reserve-filter-toolbar').nextElementSibling.children).toHaveLength(9);
        rerender(<RouteSkeletonPreview pathname="/business" search="?tab=analytics" />);
        const statistics = container.querySelector('.reserve-statistics-tab');
        expect(statistics).toBeInTheDocument();
        expect(statistics.querySelector('.reserve-filter-toolbar')).toBeInTheDocument();
        expect(statistics.querySelectorAll('.reserve-segmented-btn')).toHaveLength(3);
        for (const label of ['평균 별점', '리뷰 수', '예약금 순결제액', '광고 노출', '예약 추이', '상태별 분포', '광고 성과']) {
            expect(statistics).toHaveTextContent(label);
        }
        expect(statistics.querySelector('button,input,select,a,textarea')).toBeNull();
    });

    it.each(['/business', '/admin'])('draws the selected news photo or list skeleton at %s', pathname => {
        const { container, rerender } = render(<RouteSkeletonPreview pathname={pathname} search="?tab=news&view=cards" />);
        expect(container.querySelector('.reserve-store-news-management .rsv-mystore-grid')).toBeInTheDocument();
        expect(container.querySelectorAll('.reserve-store-card-skeleton-info')).toHaveLength(3);
        rerender(<RouteSkeletonPreview pathname={pathname} search="?tab=news&view=list" />);
        expect(container.querySelectorAll('.reserve-store-list-row-skeleton .reserve-store-list-row-image')).toHaveLength(3);
        expect(container.querySelector('.rsv-mystore-grid')).toBeNull();
    });

    it('mirrors the mobile messenger home, a store thread, and stays blank on PC', () => {
        setWidth(390);
        const { container, unmount } = render(<RouteSkeletonPreview pathname="/messages" />);
        expect(container.querySelector('.reserve-messenger--page.is-home .reserve-messenger-brand-cover')).toBeInTheDocument();
        expect(container.querySelectorAll('.reserve-messenger-footer-tab')).toHaveLength(3);
        unmount();
        const thread = render(<RouteSkeletonPreview pathname="/messages" search="?storeId=4" />);
        expect(thread.container.querySelector('.reserve-messenger.has-mobile-thread .reserve-messenger-thread-skeleton')).toBeInTheDocument();
        thread.unmount();
        setWidth(1280);
        const pc = render(<RouteSkeletonPreview pathname="/messages" />);
        expect(pc.container.querySelector('.reserve-messenger')).toBeNull();
    });

    it.each([[820, '700px', '20px 24px 80px'], [1280, '1200px', '32px 24px 80px']])(
        'frames store detail like the page at %ipx', (width, maxWidth, padding) => {
            setWidth(width);
            const { container } = render(<RouteSkeletonPreview pathname="/store/12" />);
            expect(container.querySelector('.reserve-page-container')).toHaveStyle({ maxWidth, padding });
        });

    it('renders the editing question and nine choice slots on the edit route', () => {
        const { container } = render(<RouteSkeletonPreview pathname="/store/12/edit" />);
        expect(container.querySelector('.reserve-onboarding-heading')).toHaveTextContent('무엇을 수정하시겠어요?');
        expect(container.querySelectorAll('.reserve-onboarding-edit-selection .reserve-service-domain-option')).toHaveLength(9);
        expect(container.querySelector('button,input,select,a,textarea')).toBeNull();
    });

    it('keeps the minimum page height while the page skeleton chunk is still on its way', async () => {
        vi.resetModules();
        let release;
        vi.doMock('./RouteSkeletonPages', () => new Promise(resolve => { release = resolve; }));
        try {
            const { RouteSkeletonPreview: FreshPreview } = await import('./RouteLoadingSkeleton');
            const { container } = render(<FreshPreview pathname="/login" />);
            expect(container.querySelector('[aria-hidden="true"] > div')).toHaveStyle({ minHeight: 'calc(100svh - 64px)' });
            expect(container.querySelector('h2')).toBeNull();
            await waitFor(() => expect(release).toBeTypeOf('function'));
            await act(async () => release({ default: () => <h2>로그인</h2> }));
            expect(container.querySelector('h2')).toHaveTextContent('로그인');
        } finally {
            vi.doUnmock('./RouteSkeletonPages');
        }
    });

    it('draws the unknown-address skeleton in the same small centered frame as NotFound', () => {
        const { container } = render(<RouteSkeletonPreview pathname="/this-does-not-exist" />);
        const frame = container.querySelector('.reserve-page-container.reserve-page-status-page');
        expect(frame).toHaveStyle({ maxWidth: '420px', textAlign: 'center' });
        // PageContainer 의 최소 높이를 그대로 써서 청크가 도착해도 푸터가 튀지 않는다.
        expect(frame.style.minHeight).toContain('100svh');
        expect(container.querySelector('.reserve-page-status__actions')).toBeInTheDocument();
        expect(container.querySelector('.reserve-route-skeleton-copy')).toBeNull();
    });

    it('matches favorites URL and saved list views without rendering interactive loading controls', () => {
        const { container, rerender } = render(<RouteSkeletonPreview pathname="/my-favorites" search="?view=list" />);
        expect(container.querySelectorAll('.reserve-store-list-row-skeleton')).toHaveLength(8);
        expect(container.querySelector('.rsv-fav-grid')).toBeNull();
        expect(container.querySelector('button, a, img')).toBeNull();
        sessionStorage.setItem('reserve:view-mode:/my-favorites', 'list');
        try {
            rerender(<RouteSkeletonPreview pathname="/my-favorites" />);
            expect(container.querySelectorAll('.reserve-store-list-row-skeleton')).toHaveLength(8);
            rerender(<RouteSkeletonPreview pathname="/my-favorites" search="?view=cards" />);
            expect(container.querySelector('.rsv-fav-grid').children).toHaveLength(8);
            expect(container.querySelector('.reserve-store-list-row-skeleton')).toBeNull();
        } finally {
            sessionStorage.removeItem('reserve:view-mode:/my-favorites');
        }
    });

    it('resolves and removes the page skeleton when the chunk is ready', async () => {
        let resolve;
        const Page = lazy(() => new Promise(yes => { resolve = yes; }));
        render(<Suspense fallback={<RouteLoadingSkeleton />}><Page /></Suspense>, { initialEntries: ['/store/register'] });
        expect(screen.getByRole('status')).toBeInTheDocument();
        await act(async () => resolve({ default: () => <h1>가게 등록</h1> }));
        expect(screen.getByRole('heading', { name: '가게 등록' })).toBeInTheDocument();
        expect(screen.queryByRole('status')).toBeNull();
    });
});
