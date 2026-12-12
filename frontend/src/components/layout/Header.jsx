import React, { lazy, Suspense, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import { ArrowLeftOutlined, MenuOutlined, SearchOutlined, LockOutlined, UserOutlined } from '../common/icons';
import { Link, useLocation, useNavigationType } from 'react-router-dom';
import useReducedMotion from '../../hooks/useReducedMotion';
import useGoBack from '../../hooks/useGoBack';
import { requestAuthenticationBack, requestAuthenticationHome } from '../../utils/authenticationNavigation';
import useWorkspaceNavigate from '../../hooks/useWorkspaceNavigate';
import useWorkspaceAction from '../../hooks/useWorkspaceAction';
import useExitAnimation from '../../hooks/useExitAnimation';
import { isDiscoveryRootPath } from '../../constants/discovery';
import useAuthStore from '../../store/useAuthStore';
import Tooltip from '../common/Tooltip';
import { requestMessengerRouteClose } from '../chat/messengerRouteTransition';
import { requestRegistrationStepBack } from '../../utils/storeRegistrationNavigation';
import { useDocumentEntry, useSkeletonShown } from './loadingPresentation';
import { colors, heights, radius } from '../../styles/tokens';
import { WorkspaceMenuContext, isWorkspacePath } from './workspaceMenu';
import { SEARCH_MOTION_DURATION_MS } from './searchTransition';

const HeaderAccountMenu = lazy(() => import('./HeaderAccountMenu'));
const HEADER_ACTION_MOTION_MS = 180;

function takeLinkClick(event) {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return false;
    event.preventDefault();
    return true;
}

function HeaderControlSlot({ kind, leaving, skipEntry = false, children }) {
    const [entering, setEntering] = useState(() => !skipEntry && !leaving);
    if (entering && (skipEntry || leaving)) setEntering(false);
    const slotRef = useRef(null);
    useLayoutEffect(() => {
        const slot = slotRef.current;
        if (!slot) return;
        if (leaving && slot.contains(document.activeElement)) {
            slot.closest('header')?.querySelector('.reserve-header-logo')?.focus({ preventScroll: true });
        }
        slot.toggleAttribute('inert', Boolean(leaving));
        if (leaving) slot.setAttribute('aria-hidden', 'true');
        else slot.removeAttribute('aria-hidden');
    }, [leaving]);
    return <span ref={slotRef} className={`reserve-header-control-slot reserve-header-${kind}-slot`
        + (entering ? ' reserve-header-control-slot--entering' : '')
        + (leaving ? ' reserve-header-control-slot--leaving' : '')}
        onAnimationEnd={event => {
            if (event.target === event.currentTarget && event.animationName === 'reserve-header-back-enter') setEntering(false);
        }}>
        {children}
    </span>;
}
HeaderControlSlot.propTypes = {
    kind: PropTypes.oneOf(['back', 'workspace-menu']).isRequired,
    leaving: PropTypes.bool,
    skipEntry: PropTypes.bool,
    children: PropTypes.node,
};

const Header = ({ restoreControls = false }) => {
    const skeletonShown = useSkeletonShown();
    const documentEntry = useDocumentEntry();
    const navigate = useWorkspaceNavigate();
    const requestAction = useWorkspaceAction();
    const location = useLocation();
    const navigationType = useNavigationType();
    const reducedMotion = useReducedMotion();
    const skipControlEntry = skeletonShown || documentEntry || restoreControls || reducedMotion;
    const isLoggedIn = useAuthStore(state => state.isLoggedIn);
    const workspaceRole = useAuthStore(state => state.user?.role);
    const currentPath = location.pathname.replace(/\/$/, '') || '/';
    const workspaceControls = useContext(WorkspaceMenuContext);
    const workspaceMenu = workspaceControls?.control;
    const showWorkspaceMenu = isLoggedIn && isWorkspacePath(currentPath, workspaceRole);
    const menu = workspaceMenu?.pathname.replace(/\/$/, '') === currentPath ? workspaceMenu : null;
    const menuAction = menu?.mobile ? (menu.expanded ? '닫기' : '열기') : (menu?.expanded ? '접기' : '펼치기');
    const menuLabel = menu ? `${menu.title} 메뉴 ${menuAction}` : '메뉴';
    const isDiscoveryRoot = isDiscoveryRootPath(location.pathname, location.search);
    const showBack = !isDiscoveryRoot;
    const goBack = useGoBack(currentPath === '/stores' || currentPath.startsWith('/store/') ? '/stores' : '/');
    const [navigationIntent, setNavigationIntent] = useState(null);
    const navigationTimerRef = useRef(null);
    const navigationStartRef = useRef(/** @type {string | null} */ (null));
    const navigationLocationRef = useRef({ location, navigationType });
    useLayoutEffect(() => { navigationLocationRef.current = { location, navigationType }; }, [location, navigationType]);
    // 뒤로가기 도구가 없어질 때도 접힘 모션이 끝날 때까지 DOM을 유지한다.

    const { shouldRender: backMounted } = useExitAnimation(showBack, HEADER_ACTION_MOTION_MS, true);
    const { shouldRender: workspaceMounted } = useExitAnimation(showWorkspaceMenu, HEADER_ACTION_MOTION_MS, true);
    // 모션 최소화에서는 애니메이션이 꺼져 있으므로 남겨 둘 이유가 없다 — 즉시 나타나고 사라진다.
    const renderBack = reducedMotion ? showBack : backMounted;
    const renderWorkspaceMenu = reducedMotion ? showWorkspaceMenu : workspaceMounted;
    // 버튼이 계속 필요한 경로 사이에서는 같은 DOM을 유지하고, 실제로 없어질 때만 접는다.
    const backLeaving = renderBack && !showBack;
    const workspaceLeaving = renderWorkspaceMenu && !showWorkspaceMenu;
    const searchTarget = '/search';
    const searchLeaving = navigationIntent?.intent === 'search'
        && navigationIntent.pathname === location.pathname && navigationIntent.hash === location.hash;

    const cancelNavigation = useCallback(() => {
        if (navigationTimerRef.current) window.clearTimeout(navigationTimerRef.current);
        navigationTimerRef.current = null;
        navigationStartRef.current = null;
        // 같은 history key로 앞으로 돌아와도 완료된 이동의 잠금이 되살아나지 않는다.
        setNavigationIntent(null);
    }, []);
    useEffect(() => () => {
        const next = navigationLocationRef.current;
        // 같은 화면의 기본 선택 주소 보정은 이미 누른 검색 이동을 취소하지 않는다.
        if (next.navigationType === 'REPLACE' && next.location.key !== location.key
            && next.location.pathname === location.pathname && next.location.hash === location.hash) return;
        cancelNavigation();
    }, [location.key, location.pathname, location.hash, cancelNavigation]);
    useEffect(() => cancelNavigation, [cancelNavigation]);

    // 검색은 퇴장 모션 뒤 이동하고 뒤로가기는 바로 이동한다. 중복 이동 잠금은 경로 커밋까지 유지한다.
    // 로고는 모션 없이 바로 이동한다(handleLogoClick).
    const runHeaderNavigation = useCallback((intent, action) => {
        if (navigationStartRef.current !== null) return;
        navigationStartRef.current = location.key;
        if (intent === 'back' || reducedMotion) {
            action();
            return;
        }

        setNavigationIntent({ intent, pathname: location.pathname, hash: location.hash });
        navigationTimerRef.current = window.setTimeout(() => {
            navigationTimerRef.current = null;
            // POP 이동은 비동기다. 경로 커밋 전 intent를 풀면 enter → leave가 다시 재생된다.
            action();
        }, intent === 'search' ? SEARCH_MOTION_DURATION_MS : HEADER_ACTION_MOTION_MS);
    }, [reducedMotion, location.key, location.pathname, location.hash]);

    const handleBack = () => {
        if (requestAuthenticationBack()) return;
        const storeQuestions = currentPath === '/store/register' || /^\/store\/\d+\/edit$/.test(currentPath);
        if (storeQuestions && requestRegistrationStepBack()) return;
        if (currentPath === '/messages' && requestMessengerRouteClose()) return;
        void requestAction(() => runHeaderNavigation('back', goBack));
    };

    const handleSearchEntry = event => {
        if (!takeLinkClick(event)) return;
        void requestAction(() => runHeaderNavigation('search', () => navigate(searchTarget, {
            state: {
                searchEntry: true,
                searchOrigin: { key: navigationLocationRef.current.location.key, left: window.scrollX, top: window.scrollY },
            },
        })));
    };

    const handleAccountEntry = (event, target) => {
        if (!takeLinkClick(event)) return;
        void navigate(target);
    };

    // 로고 자체는 정적으로 두고 목적지의 진입 모션만 사용한다.

    const handleLogoClick = event => {
        if (!takeLinkClick(event)) return;
        if (location.pathname === '/') {
            window.scrollTo({ top: 0, behavior: reducedMotion ? 'auto' : 'smooth' });
            return;
        }
        // 메시지 화면에서는 뒤로가기 버튼과 같이 닫힘 애니메이션을 먼저 재생하고 홈으로 간다.
        // 메시지 화면을 떠나는 이동에는 페이지 전환 슬라이드가 걸리지 않아 두 애니메이션이 겹치지 않는다.
        if (currentPath === '/messages' && requestMessengerRouteClose('/')) return;
        if (currentPath === '/login' && requestAuthenticationHome()) return;
        navigate('/', { state: { reserveRouteMotion: 'from-left', reserveHomeEntry: true } });
    };

    return (
        <header data-skeleton-shown={skeletonShown ? 'true' : undefined} className={'reserve-header' + (!isLoggedIn ? ' reserve-header-is-guest' : '') + (showBack ? ' reserve-header-has-back' : '') + (renderWorkspaceMenu ? ' reserve-header-has-workspace-menu' : '') + (searchLeaving ? ' reserve-header--search-leaving' : '')}
            inert={searchLeaving ? true : undefined} aria-busy={searchLeaving || undefined}
            style={{ ...(isDiscoveryRoot ? { ...styles.header, boxShadow: 'none' } : styles.header), '--reserve-search-motion-duration': `${SEARCH_MOTION_DURATION_MS}ms` }}>
            <div className="reserve-header-inner" style={styles.inner}>
                <div className="reserve-header-brand">
                    {renderWorkspaceMenu && <HeaderControlSlot kind="workspace-menu" leaving={workspaceLeaving} skipEntry={skipControlEntry}>
                    <Tooltip title={menuLabel} disabled={workspaceLeaving || searchLeaving || menu?.mobile && menu.expanded}><button type="button" id={menu?.buttonId} className="reserve-header-workspace-menu"
                        onClick={menu?.toggle} disabled={!menu || workspaceLeaving}
                        data-input-modality={workspaceControls?.inputModality}
                        aria-label={menuLabel}
                        aria-expanded={menu?.expanded ?? false} aria-controls={menu?.controlsId}
                        aria-haspopup={menu?.mobile ? 'dialog' : undefined}>
                        <MenuOutlined aria-hidden="true" />
                    </button></Tooltip></HeaderControlSlot>}
                    {renderBack && (
                        <HeaderControlSlot kind="back" leaving={backLeaving} skipEntry={skipControlEntry}>
                        <button type="button" className={'reserve-header-back' + (backLeaving ? ' reserve-header-back--leaving' : '')}
                            onClick={handleBack} aria-label="이전 화면으로 돌아가기" disabled={backLeaving}
                            >
                            <ArrowLeftOutlined aria-hidden="true" />
                        </button></HeaderControlSlot>
                    )}
                    <a className="reserve-header-logo"
                        href="/" onClick={handleLogoClick} style={styles.logo} aria-label="RESERVE 홈">
                        <span className="reserve-header-logo-wordmark" aria-hidden="true">RESERVE</span>
                    </a>
                </div>
                <div className="reserve-header-actions" style={styles.actions}>
                    <Link to={searchTarget} state={{ searchEntry: true }} onClick={handleSearchEntry} className="reserve-header-search" aria-label="통합 검색">
                        <SearchOutlined aria-hidden="true" />
                    </Link>
                    {isLoggedIn ? (
                        <Suspense fallback={<span className="reserve-header-account-loading" aria-hidden="true" style={styles.avatarFallback} />}>
                            <HeaderAccountMenu />
                        </Suspense>
                    ) : (
                        <div className="reserve-header-guest-actions" style={styles.guestActions}>
                            <Tooltip title="로그인"><Link to="/login" className="reserve-header-search" aria-label="로그인" onClick={event => handleAccountEntry(event, '/login')}><LockOutlined aria-hidden="true" /></Link></Tooltip>
                            <Tooltip title="회원가입"><Link to="/signup" className="reserve-header-search" aria-label="회원가입" onClick={event => handleAccountEntry(event, '/signup')}><UserOutlined aria-hidden="true" /></Link></Tooltip>
                        </div>
                    )}
                </div>
            </div>
        </header>
    );
};

/*
 * 인증 복구 동안 정적 헤더 틀을 유지하고 인증이 필요한 검색·계정 도구는 붙이지 않는다.
 */
export function HeaderPlaceholder({ discoveryRoot = false, workspace = false }) {
    return (
        <div className={'reserve-boot-shell-header' + (!discoveryRoot ? ' reserve-header-has-back' : '') + (workspace ? ' reserve-header-has-workspace-menu' : '')} aria-hidden="true" style={discoveryRoot ? { ...styles.header, boxShadow: 'none' } : styles.header}>
            <div className="reserve-header-inner" style={styles.inner}>
                <div className="reserve-header-brand">
                    {workspace && <span className="reserve-header-control-slot reserve-header-workspace-menu-slot"><span className="reserve-header-workspace-menu"><MenuOutlined /></span></span>}
                    {!discoveryRoot && <span className="reserve-header-control-slot reserve-header-back-slot"><span className="reserve-header-back"><ArrowLeftOutlined /></span></span>}
                    <span className="reserve-header-logo" style={{ color: styles.logo.color }}>
                        <span className="reserve-header-logo-wordmark">RESERVE</span>
                    </span>
                </div>
            </div>
        </div>
    );
}
HeaderPlaceholder.propTypes = { discoveryRoot: PropTypes.bool, workspace: PropTypes.bool };

const styles = {
    header: {
        // 배경이 비치는 헤더는 불투명 토큰 대신 테마 전용 색을 사용한다.
        backgroundColor: 'var(--c-header-bg, rgba(255, 255, 255, 0.9))',
        backdropFilter: 'blur(20px)',
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        padding: 0,
        position: 'sticky',
        top: 0,
        zIndex: 1000,

        boxShadow: `inset 0 -1px 0 ${colors.border.light}`,
        height: heights.header,
        width: '100%',
        boxSizing: 'border-box',
    },
    inner: {
        width: '100%',
        maxWidth: 1248,
        height: '100%',
        margin: '0 auto',
        padding: '0 24px',
        boxSizing: 'border-box',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
    },
    logo: {
        color: colors.primary.main,
        textDecoration: 'none',
        cursor: 'pointer',
    },
    actions: { display: 'flex', alignItems: 'center' },
    guestActions: { display: 'flex', alignItems: 'center', gap: 4 },
    avatarFallback: { width: 36, height: 36, borderRadius: radius.full, background: colors.primary.light },
};

Header.propTypes = { restoreControls: PropTypes.bool };
export default Header;
