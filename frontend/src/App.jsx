import React, { useState, useEffect, useLayoutEffect, useMemo, useRef, useContext, lazy, Suspense } from 'react';
import { BrowserRouter, Routes, Route, Navigate, matchPath, useLocation, useNavigationType } from 'react-router-dom';
import SessionQueryProvider from './components/common/SessionQueryProvider';
import ServiceAdmissionProvider from './components/common/ServiceAdmissionProvider';
import RequestDelayNotice from './components/common/RequestDelayNotice';
import WorkspaceNavigationProvider from './components/layout/WorkspaceNavigationProvider';
import WorkspaceMenuProvider from './components/layout/WorkspaceMenuProvider';
import { isWorkspacePath } from './components/layout/workspaceMenu';
import LoginFeedback from './components/layout/LoginFeedback';
import { isLegacyAppOrigin } from './config/siteUrls';
import { uiIconConfig } from './components/common/uiIconConfig';
import { Layout, ConfigProvider, App as AntApp } from 'antd';
import koKR from 'antd/locale/ko_KR';
import useAuthStore from './store/useAuthStore';
import { colors } from './styles/tokens';
import { appMessageConfig, buildThemeConfig, validateMessages } from './components/common/appProviderConfig';
import useTheme from './hooks/useTheme';
import { GlassPreviewContext } from './components/common/glassPreviewContext';
import { useSharedGlassPreview } from './components/member/useMyPageGlassPreview';
import useImagePreviewSwipe from './hooks/useImagePreviewSwipe';
import useModalScrollLock from './hooks/useModalScrollLock';
import { useWindowWidth } from './hooks/useWindowWidth';
import useRouteSeo from './hooks/useRouteSeo';
import useReducedMotion from './hooks/useReducedMotion';
import { installRecentSearchPrivacyBoundary } from './utils/recentSearches';
import { lazyPage, lazyPublicPage, preloadInitialPage } from './components/layout/publicPageLoader';
import { markStartup } from './utils/startupTiming';

// 페이지는 처음 방문할 때 청크를 요청하고 공통 앱 셸은 정적으로 가져온다.

const LiquidGlassSurface = import.meta.env.VITE_RESERVE_GLASS_PREVIEW
    ? lazy(() => import('./components/common/LiquidGlassSurface').catch(() => ({ default: () => null })))
    : null;

const Home = lazyPublicPage('/', () => import('./pages/Home'));
const SearchPage = lazyPublicPage('/search', () => import('./pages/Search'));
const Feed = lazyPublicPage('/feed', () => import('./pages/discovery/Feed'));
const FeedDetail = lazyPublicPage('/feed/posts/:id', () => import('./pages/discovery/FeedDetail'));
const PublicProfile = lazyPublicPage('/profile/:publicId', () => import('./pages/member/PublicProfile'), 'PublicProfile');
const ChatParticipantProfile = lazyPage(() => import('./pages/member/ChatParticipantProfile'));
const FeedNotifications = lazyPage(() => import('./pages/discovery/FeedNotifications'));
const Benefits = lazyPublicPage('/benefits', () => import('./pages/discovery/Benefits'));
const BenefitDetail = lazyPublicPage('/benefits/:id', () => import('./pages/discovery/BenefitDetail'));
const Login = lazyPublicPage('/login', () => import('./pages/auth/Login'));
const ApproveQrLogin = lazy(() => import('./pages/auth/ApproveQrLogin'));
const CheckInQr = lazy(() => import('./pages/reservation/CheckInQr'));
const Signup = lazyPublicPage('/signup', () => import('./pages/auth/Signup'));
const SignupLegalLayout = lazy(() => import('./components/layout/SignupLegalLayout'));
const RecoveryPage = lazyPublicPage('/forgot-password', () => import('./pages/auth/RecoveryPage'));
const WithdrawalRecovery = lazy(() => import('./pages/auth/WithdrawalRecovery'));
const OAuthCallback = lazy(() => import('./pages/auth/OAuthCallback'));
const StoreList = lazyPublicPage('/stores', () => import('./pages/store/StoreList'));
const StoreDetail = lazyPublicPage('/store/:id', () => import('./pages/store/StoreDetail'));
const StoreRegister = lazyPage(() => import('./pages/store/StoreRegister'));
const StoreEdit = lazyPage(() => import('./pages/store/StoreEdit'));
const MyStores = lazyPage(() => import('./pages/store/MyStores'), 'MyStores');
const Drafts = lazyPage(() => import('./pages/drafts/Drafts'));
const MyReservations = lazyPage(() => import('./pages/reservation/MyReservations'));
const Waiting = lazyPublicPage('/waiting', () => import('./pages/discovery/Waiting'));
const BusinessPanel = lazyPage(() => import('./pages/business/BusinessPanel'));
const MyPage = lazyPage(() => import('./pages/member/MyPage'));
const LegacyActivityRedirect = lazyPage(() => import('./pages/member/MyActivity'));
const PaymentResult = lazy(() => import('./pages/payment/PaymentResult'));
const AdminPanel = lazyPage(() => import('./pages/admin/AdminPanel'));
const Terms = lazyPublicPage('/terms', () => import('./pages/legal/Terms'));
const SocialAgreement = lazy(() => import('./pages/auth/SocialAgreement'));
const Privacy = lazyPublicPage('/privacy', () => import('./pages/legal/Privacy'));
const ReservationNotice = React.lazy(() => import('./pages/legal/ReservationNotice'));
const ContentSources = lazyPublicPage('/content-sources', () => import('./pages/legal/ContentSources'));
const OperationGuide = lazyPublicPage('/operation-guide', () => import('./pages/legal/OperationGuide'));
const UserGuide = lazyPublicPage('/guide/user', () => import('./pages/legal/UserGuide'));
const BusinessGuide = lazyPublicPage('/guide/business', () => import('./pages/legal/BusinessGuide'));
const CommonGuide = lazyPublicPage('/guide/common', () => import('./pages/legal/CommonGuide'));
const MessagesPage = lazyPage(() => import('./pages/member/MessagesPage'));

const NotFound = lazy(() => import('./pages/NotFound'));
const LegacyDomainNotice = lazy(() => import('./components/layout/LegacyDomainNotice'));
// 로그인한 사용자만 쓰는 통합 메신저는 익명 랜딩의 초기 번들에서 제외한다.
const MessengerShell = lazy(() => import('./components/chat/MessengerShell'));
const DiscoverySwipe = lazy(() => import('./components/layout/DiscoverySwipe'));

import Header, { HeaderPlaceholder } from './components/layout/Header';
import DiscoveryNav from './components/layout/DiscoveryNav';
import RouteLoadingSkeleton from './components/layout/RouteLoadingSkeleton';
import { resolveRouteSkeletonLocation } from './components/layout/routeSkeletonKind';
import { applyRouteEntryMotion, clearRouteEntryMotion, getRouteHistoryIndex, isSearchPath, resolveRouteEntryMotion, trackAccountEntry } from './components/layout/routeEntryMotion';
import { SEARCH_MOTION_DURATION_MS } from './components/layout/searchTransition';
import { TooltipScopeContext } from './components/common/tooltipScope';
import { LoadingPresentationContext, useRouteLoadingPresentation, useDocumentEntry, useSkeletonShown } from './components/layout/loadingPresentation';
import { DISCOVERY_NAV_ITEMS, isDiscoveryRootPath } from './constants/discovery';
import AppFooter from './components/layout/Footer';
import { PublicGuideFooter } from './components/layout/FooterContent';
import { prerenderedGuide } from './pages/legal/guideRoutes';
import OfflineBanner from './components/layout/OfflineBanner';
import { loadingConfig } from './components/common/loadingConfig';
import PrivateRoute from './components/PrivateRoute';
import ScrollToTop from './components/ScrollToTop';
import { AppErrorBoundary, RouteErrorBoundary } from './components/layout/AppErrorBoundary';

const { Content } = Layout;
const renderDiscoveryRoutes = () => Object.entries({ '/': Home, '/stores': StoreList, '/benefits': Benefits, '/waiting': Waiting, '/feed': Feed })
    .map(([path, Page]) => <Route key={path} path={path} element={<Page />} />);
const renderDiscoveryNeighbor = location => <Routes location={location}>{renderDiscoveryRoutes()}</Routes>;

// 브라우저가 네트워크 대기 중에도 유휴 콜백을 실행하므로 현재 경로의 Suspense 안에서 예약해요.
function DiscoveryNeighborPreload() {
    const { pathname, search } = useLocation();
    useEffect(() => {
        if (!isDiscoveryRootPath(pathname, search) || navigator.connection?.saveData) return undefined;
        const path = pathname.replace(/\/$/, '') || '/';
        const index = DISCOVERY_NAV_ITEMS.findIndex(item => item.to === path);
        const preloadNeighbors = () => {
            for (const item of [DISCOVERY_NAV_ITEMS[index - 1], DISCOVERY_NAV_ITEMS[index + 1]]) {
                if (item) preloadInitialPage(item.to);
            }
        };
        if (typeof window.requestIdleCallback === 'function') {
            const idle = window.requestIdleCallback(preloadNeighbors);
            return () => window.cancelIdleCallback(idle);
        }
        const timer = window.setTimeout(preloadNeighbors, 300);
        return () => window.clearTimeout(timer);
    }, [pathname, search]);
    return null;
}

const isMessagesPath = pathname => /^\/messages\/?$/.test(pathname);
const appLayoutStyle = { backgroundColor: colors.background.default, '--reserve-search-motion-duration': `${SEARCH_MOTION_DURATION_MS}ms` };

// 부트 셸과 실제 화면은 같은 레이아웃 클래스로 너비·좌우 여백을 공유한다.

function appLayoutClassName(pathname) {
    if (pathname === '/') return 'reserve-app-layout reserve-app-layout--home';
    if (isSearchPath(pathname)) return 'reserve-app-layout reserve-app-layout--search';
    if (isMessagesPath(pathname)) return 'reserve-app-layout reserve-app-layout--messages';
    return 'reserve-app-layout';
}

function FirstRouteCommit() {
    useEffect(() => { markStartup('route.commit'); }, []);
    return null;
}

function AppContent() {
    const location = useLocation();
    const { pathname, search } = location;
    const loginCompleting = Boolean(matchPath('/oauth2/callback', pathname));
    const authEntry = /^\/(?:login|signup(?:\/social)?|forgot-password|account-recovery)\/?$/i.test(pathname);
    const presentation = useRouteLoadingPresentation(location, useNavigationType());
    const initializeAuth = useAuthStore(state => state.initializeAuth);
    const signedIn = useAuthStore(state => state.isLoggedIn);
    const sessionRevision = useAuthStore(state => state.sessionRevision);
    const workspaceRole = useAuthStore(state => state.user?.role);
    const browserRegistrationReference = useAuthStore(state => state.browserRegistrationReference);
    const [loading, setLoading] = useState(true);

    useEffect(() => installRecentSearchPrivacyBoundary(useAuthStore), []);
    useEffect(() => {
        if (browserRegistrationReference && !matchPath('/login', pathname)) useAuthStore.getState().clearBrowserRegistration();
    }, [browserRegistrationReference, pathname]);

    useEffect(() => {
        const initAuth = async () => {
            markStartup('session.start');
            try {
                await initializeAuth();
            } finally {
                markStartup('session.end');
                setLoading(false);
            }
        };
        // 인증·네트워크 오류를 처리한 초기화는 null을 반환한다.
        void initAuth();
    }, [initializeAuth]);

    // 인증 복구 중에는 실제 배치를 공유하는 정적 헤더·탭·페이지 골격을 표시한다.
    // 인증 전에 실제 헤더·메신저를 붙이지 않아 토큰 갱신 중복을 방지한다.

    if (loading) {
        const pending = resolveRouteSkeletonLocation(pathname, search);
        const discoveryRoot = isDiscoveryRootPath(pending.pathname, pending.search);
        return (
            <LoadingPresentationContext.Provider value={presentation}>
            <Layout className={appLayoutClassName(pending.pathname) + ' reserve-boot-shell'} style={appLayoutStyle}>
                {!isSearchPath(pending.pathname) && !isMessagesPath(pending.pathname) && <HeaderPlaceholder discoveryRoot={discoveryRoot} workspace={isWorkspacePath(pending.pathname, workspaceRole)} />}
                {discoveryRoot && <DiscoveryNav pendingPathname={pending.pathname} />}
                <Content>
                    <RouteLoadingSkeleton />
                </Content>
                {presentation.documentEntry && prerenderedGuide(pending.pathname) && <PublicGuideFooter />}
            </Layout>
            </LoadingPresentationContext.Provider>
        );
    }

    return (
        <LoadingPresentationContext.Provider value={presentation}>
        <AntApp message={appMessageConfig}>
            <RequestDelayNotice />
            <LoginFeedback />
            <SessionQueryProvider key={sessionRevision} liveUpdatesEnabled={!loginCompleting && (signedIn || !authEntry)}>
                <ServiceAdmissionProvider enabled={!loginCompleting}>
                    <WorkspaceNavigationProvider><WorkspaceMenuProvider><AppRoutes /></WorkspaceMenuProvider></WorkspaceNavigationProvider>
                </ServiceAdmissionProvider>
            </SessionQueryProvider>
        </AntApp>
        </LoadingPresentationContext.Provider>
    );
}

function AppRoutes() {
    const isLoggedIn = useAuthStore((state) => !!state.user);
    const { pathname, search, key: locationKey, state: locationState } = useLocation();
    const isOAuthCallback = Boolean(matchPath('/oauth2/callback', pathname));
    const displayLocation = resolveRouteSkeletonLocation(pathname, search);
    const discoveryRoot = isDiscoveryRootPath(displayLocation.pathname, displayLocation.search);
    const isSearchLayout = isSearchPath(displayLocation.pathname);
    const isMessagesLayout = isMessagesPath(displayLocation.pathname);
    const reducedMotion = useReducedMotion();
    const skeletonShown = useSkeletonShown();
    const presentation = useContext(LoadingPresentationContext);
    const documentEntry = useDocumentEntry();
    const navigationType = useNavigationType();
    const isSearchPage = isSearchPath(pathname);
    const routeContentRef = useRef(null);
    const mobileDiscovery = useWindowWidth() <= 767 && discoveryRoot && !isOAuthCallback;
    const previousPathnameRef = useRef(/** @type {string | null} */ (null));
    const previousDiscoveryTabRef = useRef(null);
    const previousHistoryIndexRef = useRef(null);
    const accountEntriesRef = useRef(new Set());
    useRouteSeo();

    useLayoutEffect(() => {
        const content = routeContentRef.current;
        const normalizedPath = pathname.replace(/\/$/, '') || '/';
        const currentTabIndex = isDiscoveryRootPath(pathname, search)
            ? DISCOVERY_NAV_ITEMS.findIndex(item => item.to === normalizedPath)
            : -1;
        const previousPathname = previousPathnameRef.current;
        const previousTabIndex = previousDiscoveryTabRef.current;
        const historyIndex = getRouteHistoryIndex();
        const pathnameChanged = previousPathname !== pathname;
        const accountEntry = trackAccountEntry(accountEntriesRef.current, {
            previousHistoryIndex: previousHistoryIndexRef.current, historyIndex, navigationType, pathnameChanged,
            fromAccount: locationState?.reserveRouteMotion === 'account',
        });
        const routeMotion = resolveRouteEntryMotion({
            previousPathname,
            pathname,
            previousDiscoveryTabIndex: previousTabIndex,
            currentDiscoveryTabIndex: currentTabIndex,
            previousHistoryIndex: previousHistoryIndexRef.current,
            historyIndex,
            navigationType,
            explicitDirection: locationState?.reserveRouteMotion,
        });
        // 검색 뒤 복원되는 헤더와 본문에 같은 진입 표식을 둔다. 쿼리 정규화에서는 유지한다.
        if (pathnameChanged) {
            content?.parentElement?.toggleAttribute('data-search-restored',
                isSearchPath(previousPathname) && !isSearchPage);
        }

        applyRouteEntryMotion(content, {
            pathnameChanged, accountEntry, reducedMotion,
            messagesEntry: isMessagesPath(pathname),
            direction: routeMotion,
            skeletonShown: presentation?.getSnapshot() ?? skeletonShown,
            documentEntry,
        });
        previousPathnameRef.current = pathname;
        previousDiscoveryTabRef.current = currentTabIndex;
        previousHistoryIndexRef.current = historyIndex;
    }, [pathname, search, locationKey, locationState, navigationType, isSearchPage, skeletonShown, presentation, documentEntry, reducedMotion]);

    return (
        <TooltipScopeContext.Provider value={locationKey}>
        <Layout className={appLayoutClassName(displayLocation.pathname)} style={appLayoutStyle}>
            <ScrollToTop />
            <OfflineBanner />
            {!isSearchLayout && !isMessagesLayout && (isOAuthCallback ? <HeaderPlaceholder discoveryRoot={discoveryRoot} />
                : <Header restoreControls={isMessagesPath(presentation?.previousPathname) || isSearchPath(presentation?.previousPathname)} />)}
            {discoveryRoot && <DiscoveryNav pendingPathname={isOAuthCallback ? displayLocation.pathname : undefined} />}
            <Content ref={routeContentRef} className={mobileDiscovery ? 'reserve-discovery-swipe-surface' : undefined}
                data-document-entry={documentEntry ? 'true' : undefined}
                onAnimationEnd={event => {
                    if (event.target === event.currentTarget && (event.animationName.startsWith('reserve-discovery-page-from-')
                        || event.animationName === 'reserve-messages-route-in')) {
                        clearRouteEntryMotion(routeContentRef.current);
                    }
                }}>
                {/* 라우트 콘텐츠의 렌더 오류는 여기서 멈춘다 — 헤더·푸터는 남아 다른 화면으로 갈 수 있다. */}
                <RouteErrorBoundary>
                {isLegacyAppOrigin() && <Suspense fallback={null}><LegacyDomainNotice /></Suspense>}
                <Suspense fallback={<RouteLoadingSkeleton />}>
                <Routes>
                    {/* 공용 페이지 */}
                    {renderDiscoveryRoutes()}
                    <Route path="/search" element={<SearchPage />} />
                    <Route path="/benefits/:id" element={<BenefitDetail />} />
                    <Route path="/feed/posts/:id" element={<FeedDetail />} />
                    <Route path="/profile/:publicId" element={<PublicProfile />} />
                    <Route path="/feed/u/:publicId" element={<PublicProfile legacy />} />
                    <Route path="/login" element={<Login />} />
                    <Route path="/forgot-password" element={<RecoveryPage />} />
                    <Route path="/account-recovery" element={<RecoveryPage accountProtection />} />
                    <Route path="/oauth2/callback" element={<OAuthCallback />} />
                    <Route path="/store/:id" element={<StoreDetail />} />
                    <Route element={<SignupLegalLayout signup={<Signup />} socialAgreement={<SocialAgreement />} />}>
                        <Route path="/signup" element={null} />
                        <Route path="/signup/social" element={null} />
                        <Route path="/terms" element={<Terms />} />
                        <Route path="/privacy" element={<Privacy />} />
                    </Route>
                    <Route path="/content-sources" element={<ContentSources />} />
                    <Route path="/operation-guide" element={<OperationGuide />} />
                    <Route path="/guide/user" element={<UserGuide />} />
                    <Route path="/guide/business" element={<BusinessGuide />} />
                    <Route path="/guide/common" element={<CommonGuide />} />

                    {/* OWNER / ADMIN 전용 */}
                    <Route element={<PrivateRoute allowedRoles={['ADMIN', 'BUSINESS']} />}>
                        <Route path="/qr/check-in" element={<CheckInQr />} />
                        <Route path="/profile/chat/:roomId" element={<ChatParticipantProfile />} />
                        <Route path="/business" element={<BusinessPanel />} />
                    </Route>

                    {/* ADMIN 전용 */}
                    <Route element={<PrivateRoute allowedRoles={['ADMIN']} />}>
                        <Route path="/admin" element={<AdminPanel />} />
                    </Route>

                    {/* 로그인 유저 공통 */}
                    <Route element={<PrivateRoute />}>
                        <Route path="/qr/approve" element={<ApproveQrLogin />} />
                        <Route path="/withdrawal-recovery" element={<WithdrawalRecovery />} />
                        <Route path="/reservation-notice/:storeId" element={<ReservationNotice />} />
                        <Route path="/feed/notifications" element={<FeedNotifications />} />
                        <Route path="/my-stores" element={<MyStores />} />
                        <Route path="/store/register" element={<StoreRegister />} />
                        <Route path="/store/:id/edit" element={<StoreEdit />} />
                        <Route path="/my-reservations" element={<MyReservations />} />
                        <Route path="/profile" element={<PublicProfile own />} />
                        <Route path="/my-activity" element={<LegacyActivityRedirect />} />
                        <Route path="/my-favorites" element={<LegacyActivityRedirect legacyFavorites />} />
                        <Route path="/drafts" element={<Drafts />} />
                        <Route path="/payment/result" element={<PaymentResult />} />
                        <Route path="/my-page" element={<MyPage />} />
                        <Route path="/messages" element={<MessagesPage />} />
                    </Route>

                    {/* 위 어디에도 맞지 않는 주소. robots noindex 는 useRouteSeo 가 경로 기준으로 붙인다. */}
                    <Route path="*" element={<NotFound />} />
                </Routes>
                <FirstRouteCommit />
                {mobileDiscovery && <DiscoveryNeighborPreload />}
                </Suspense>
                </RouteErrorBoundary>
            </Content>
            {mobileDiscovery && <Suspense fallback={null}>
                <DiscoverySwipe contentRef={routeContentRef} renderNeighbor={renderDiscoveryNeighbor} />
            </Suspense>}

            {!isMessagesLayout && !isSearchLayout && <AppFooter />}
            {/* 라우트마다 붙이지 않고 레이아웃에 한 번만 둔다. 익명 사용자는 청크도 받지 않는다. */}
            {isLoggedIn && !isOAuthCallback && (
                <LoadingPresentationContext.Provider value={null}>
                <Suspense fallback={null}>
                    <MessengerShell />
                </Suspense>
                </LoadingPresentationContext.Provider>
            )}
        </Layout>
        </TooltipScopeContext.Provider>
    );
}

function App() {
    // 테마의 색 리터럴과 AntD 알고리즘을 함께 전환한다.

    const { resolvedTheme, accentColors } = useTheme();
    const glass = useSharedGlassPreview();
    // 훅·직접 미리보기 두 경로를 지원하도록 DOM 기준 스와이프 처리기를 한 번 설치한다.

    useImagePreviewSwipe();
    useModalScrollLock();
    const themeConfig = useMemo(
        () => buildThemeConfig(resolvedTheme === 'dark', accentColors),
        // 안정 참조인 accentColors 객체를 의존성으로 사용해 컴파일러가 추론한 경계를 유지한다.

        [resolvedTheme, accentColors]
    );

    return (
            <BrowserRouter useTransitions={false}>
                <ConfigProvider
                    locale={koKR}
                    theme={themeConfig}
                    {...uiIconConfig}
                    {...loadingConfig}
                    select={{ ...uiIconConfig.select, ...loadingConfig.select }}
                    form={{ validateMessages }}
                >
                    {/* 앱 셸 오류도 경계에서 처리해 전체 화면이 비지 않게 한다. */}
                    <AppErrorBoundary>
                        {import.meta.env.VITE_RESERVE_GLASS_PREVIEW
                            ? <GlassPreviewContext value={glass}><AppContent /></GlassPreviewContext>
                            : <AppContent />}
                        {LiquidGlassSurface && glass && <Suspense fallback={null}>
                            <LiquidGlassSurface dark={resolvedTheme === 'dark'} />
                        </Suspense>}
                    </AppErrorBoundary>
                </ConfigProvider>
            </BrowserRouter>
    );
}

export default App;
