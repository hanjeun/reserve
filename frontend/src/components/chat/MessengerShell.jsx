import React, { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import { Badge } from 'antd';
import { CloseOutlined } from '../common/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocation, useNavigate } from 'react-router-dom';
import { chatService } from '../../services';
import { chatKeys } from '../../hooks/queryKeys';
import { useWindowWidth } from '../../hooks';
import useMessagesEntry from '../../hooks/useMessagesEntry';
import useAuthStore from '../../store/useAuthStore';
import useMessengerStore, { messengerIdentityOf } from '../../store/useMessengerStore';
import { breakpoints } from '../../styles/tokens';
import MessengerLauncherVisual from './MessengerLauncherVisual';
import { chatListQueryPolicy, shouldAutoRefreshChatMetadata } from './chatListQueryPolicy';
import { chatUnreadCounts } from './chatUnread';
import MessengerPanelSkeleton from './MessengerPanelSkeleton';
import localAiStatusQuery from './localAiStatusQuery';
import Tooltip from '../common/Tooltip';
import { LoadingPresentationContext, createLoadingPresentation } from '../layout/loadingPresentation';

const MessengerContent = lazy(() => import('./MessengerContent'));
const BADGE_POLL_MS = 60000;

function replayPanelEntry(animation) {
    if (!animation) return;
    animation.currentTime = 0;
    animation.play();
}

// 저장한 목적지는 표시만 제어하며 대화 참가 권한은 서버에서 다시 확인한다.
function searchMessageReturn(location, role) {
    const saved = location.state?.searchReturn;
    const keyword = new URLSearchParams(location.search).get('keyword')?.trim();
    if (!keyword || keyword.length > 100 || saved?.keyword !== keyword) return null;
    if (saved.path === '/messages') return { path: saved.path, kind: 'home' };
    if (saved.path === '/messages?kind=support') return { path: saved.path, kind: 'support' };
    const match = typeof saved.path === 'string' && /^\/messages\?(storeId|ownerRoomId)=([1-9]\d*)$/.exec(saved.path);
    if (!match || !Number.isSafeInteger(Number(match[2])) || match[1] === 'ownerRoomId' && !['BUSINESS', 'ADMIN'].includes(role)) return null;
    return { path: saved.path, kind: match[1] === 'storeId' ? 'store' : 'owner', id: Number(match[2]) };
}
const searchReturnElement = path => [...document.querySelectorAll('.reserve-search-content a')]
    .find(link => link.getAttribute('href') === path);

// 패널을 실제로 연 한 번의 이동만 기록한다. 뒤쪽 페이지와 골격 표시 기록을 공유하지 않는다.
function MessengerPanelBody({ coverImageSrc, onFollowTitle }) {
    const identity = useMessengerStore(state => state.sessionIdentity);
    const view = useMessengerStore(state => state.view);
    const activeThread = useMessengerStore(state => state.activeThread);
    const selection = useMessengerStore(state => state.selection);
    const navigationKey = `${identity}:${view}:${activeThread}:${selection.kind}:${selection.storeId ?? selection.roomId ?? ''}`;
    const presentation = useMemo(() => createLoadingPresentation(navigationKey), [navigationKey]);
    return <LoadingPresentationContext.Provider value={presentation}>
        <Suspense fallback={<MessengerPanelSkeleton view={view} thread={view === 'conversations' && activeThread} />}>
            <MessengerContent surface="panel" coverImageSrc={coverImageSrc} onFollowTitle={onFollowTitle} />
        </Suspense>
    </LoadingPresentationContext.Provider>;
}
MessengerPanelBody.propTypes = { coverImageSrc: PropTypes.string, onFollowTitle: PropTypes.func.isRequired };

/** 로그인 영역 전체의 단일 런처. PC는 패널, 모바일은 /messages 화면으로 진입한다. */
const MessengerShell = ({ launcherImageSrc = null, coverImageSrc }) => {
    const location = useLocation();
    const navigate = useNavigate();
    const { pathname } = location;
    const { openMessages } = useMessagesEntry();
    const width = useWindowWidth();
    const user = useAuthStore((state) => state.user);
    const sessionRevision = useAuthStore((state) => state.sessionRevision);
    const open = useMessengerStore((state) => state.open);
    const storeOpenRevision = useMessengerStore((state) => state.storeOpenRevision);
    const closePanel = useMessengerStore((state) => state.closePanel);
    const syncIdentity = useMessengerStore((state) => state.syncIdentity);
    const view = useMessengerStore((state) => state.view);
    const selection = useMessengerStore((state) => state.selection);
    const activeThread = useMessengerStore((state) => state.activeThread);
    const settledSession = useAuthStore(state => state.isLoggedIn && !state.authRestoring && !state.isLoggingOut && state.user?.termsAgreed !== false);
    const queryClient = useQueryClient();
    const aiMemberId = settledSession && user?.role === 'ADMIN' ? user.id : null;
    useEffect(() => {
        if (aiMemberId != null) void queryClient.prefetchQuery(localAiStatusQuery(aiMemberId, sessionRevision));
    }, [aiMemberId, queryClient, sessionRevision]);
    const identity = messengerIdentityOf({ user, sessionRevision });
    const isMobile = width < breakpoints.tablet;
    const isMessagesPage = /^\/messages\/?$/.test(pathname);
    const isSearchPage = /^\/search\/?$/.test(pathname);
    const searchReturn = isSearchPage ? searchMessageReturn(location, user?.role) : null;
    const searchReturnPath = searchReturn?.path ?? null;
    const selectedReturn = searchReturn?.kind === 'home' ? view === 'home'
        : activeThread && selection.kind === searchReturn?.kind
            && (searchReturn.kind === 'support' || (selection.storeId ?? selection.roomId) === searchReturn.id);
    const capturedSearchPath = !isMobile && settledSession && open && selectedReturn ? searchReturnPath : null;
    // 검색 복귀 힌트는 현재 방문·계정에만 적용해 기존 패널이 노출되지 않게 한다.
    const [searchPanelVisit, setSearchPanelVisit] = useState(() => ({ key: location.key, identity, path: capturedSearchPath }));
    if (searchPanelVisit.key !== location.key || searchPanelVisit.identity !== identity) {
        setSearchPanelVisit({ key: location.key, identity, path: capturedSearchPath });
    }
    const searchPanelAllowed = settledSession && searchReturnPath && searchPanelVisit.key === location.key
        && searchPanelVisit.identity === identity && searchPanelVisit.path === searchReturnPath;
    const panelRef = useRef(null);
    const closeTargetRef = useRef(null);
    const panelEntryRef = useRef(null);
    const launcherRef = useRef(null);
    const returnFocusRef = useRef(null);
    const previousOpenRef = useRef(false);
    const previousStoreOpenRevisionRef = useRef(storeOpenRevision);
    const [launcherObstructed, setLauncherObstructed] = useState(false);

    // 모바일에서 런처가 입력창이나 지정된 도구를 가릴 때만 숨긴다.
    useEffect(() => {
        if (!isMobile || isMessagesPage || open || !user) return undefined;
        let frame;
        const measure = () => {
            const launcher = launcherRef.current?.getBoundingClientRect();
            if (!launcher) return;
            const obstructed = [...document.querySelectorAll('.reserve-chat-composer, [data-reserve-messenger-clearance]')].some(control => {
                const field = control.getBoundingClientRect();
                return field.width > 0 && field.height > 0 && field.left < launcher.right && field.right > launcher.left
                    && field.top < launcher.bottom && field.bottom > launcher.top;
            });
            setLauncherObstructed(obstructed);
        };
        const schedule = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(measure); };
        const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(schedule) : null;
        observer?.observe(document.body);
        document.addEventListener('scroll', schedule, true);
        window.addEventListener('resize', schedule);
        window.visualViewport?.addEventListener('resize', schedule);
        window.visualViewport?.addEventListener('scroll', schedule);
        schedule();
        return () => {
            cancelAnimationFrame(frame);
            observer?.disconnect();
            document.removeEventListener('scroll', schedule, true);
            window.removeEventListener('resize', schedule);
            window.visualViewport?.removeEventListener('resize', schedule);
            window.visualViewport?.removeEventListener('scroll', schedule);
        };
    }, [isMobile, isMessagesPage, open, user, pathname]);

    useEffect(() => { syncIdentity(identity); }, [identity, syncIdentity]);

    const { data: unread = 0 } = useQuery({
        queryKey: chatKeys.unread(),
        queryFn: chatService.getUnread,
        enabled: settledSession && Boolean(user) && !isMessagesPage,
        ...chatListQueryPolicy,
        refetchInterval: query => ((!isMobile && open) || isMessagesPage || !shouldAutoRefreshChatMetadata(query))
            ? false : BADGE_POLL_MS,
    });
    const { messages, notifications } = chatUnreadCounts(unread);
    const unreadCount = messages + notifications;
    const messagesLabel = unreadCount > 0
        ? `메시지, 읽지 않은 메시지 ${unreadCount}개`
        : '메시지';

    // 닫힘 애니메이션 동안만 DOM을 유지한다. 외부(가게 상세)에서 open이 켜지는 경우도 받는다.
    const [panelState, setPanelState] = useState(() => ({ open, visible: open }));
    if (open !== panelState.open) {
        setPanelState({ open, visible: open || panelState.visible });
    }
    const panelVisible = Boolean(user) && !isMobile && !isMessagesPage && (!isSearchPage || searchPanelAllowed) && panelState.visible;
    const panelOpen = panelVisible && open;
    const restoreFocus = useCallback(() => {
        const target = isSearchPage
            ? searchReturnElement(searchReturnPath) ?? document.querySelector('.reserve-search-field input')
            : returnFocusRef.current;
        if (target?.isConnected) target.focus(isSearchPage ? { preventScroll: true } : undefined);
        else launcherRef.current?.focus();
    }, [isSearchPage, searchReturnPath]);
    useLayoutEffect(() => {
        // 완료된 열림 효과는 글자 위에 남기지 않고, 가게 문의에서 재생할 참조만 보관한다.
        panelEntryRef.current = panelOpen ? panelRef.current?.getAnimations?.()
            .find(animation => animation.animationName === 'reserve-chat-in') : null;
    }, [panelOpen]);
    useLayoutEffect(() => {
        const previousRevision = previousStoreOpenRevisionRef.current;
        previousStoreOpenRevisionRef.current = storeOpenRevision;
        if (storeOpenRevision === previousRevision || !open || isMobile || isMessagesPage) return;
        replayPanelEntry(panelRef.current?.getAnimations?.().find(item => item.animationName === 'reserve-chat-in')
            ?? panelEntryRef.current);
    }, [open, storeOpenRevision, isMobile, isMessagesPage]);
    const followTitle = to => {
        if (!panelOpen || closeTargetRef.current) return;
        closeTargetRef.current = { to, key: location.key, identity };
        closePanel();
    };
    useLayoutEffect(() => {
        if (open) closeTargetRef.current = null;
    }, [open]);
    const finishClose = useCallback(() => {
        if (useMessengerStore.getState().open) return;
        const target = closeTargetRef.current;
        closeTargetRef.current = null;
        setPanelState({ open: false, visible: false });
        if (!panelVisible) return;
        if (!target) {
            restoreFocus();
            return;
        }
        // 패널을 닫는 사이 바뀐 화면이나 계정에 이전 이동을 적용하지 않아요.
        if (target.key !== location.key || target.identity !== identity || !settledSession) return;
        launcherRef.current?.focus({ preventScroll: true });
        if (target.to !== location.pathname + location.search + location.hash) navigate(target.to);
    }, [panelVisible, restoreFocus, location, identity, settledSession, navigate]);
    const handleAnimationEnd = event => {
        if (event.target === event.currentTarget && !open
            && (!event.animationName || event.animationName === 'reserve-chat-out')) finishClose();
    };
    // 브라우저가 animationend를 생략하는 예외(탭 전환·스타일 재계산)에도 닫힌 DOM이 남지 않게 한다.
    useEffect(() => {
        if (open || !panelState.visible) return undefined;
        const timer = setTimeout(finishClose, 360);
        return () => clearTimeout(timer);
    }, [open, panelState.visible, finishClose]);
    useEffect(() => {
        const wasOpen = previousOpenRef.current;
        previousOpenRef.current = panelOpen;
        if (!panelOpen || wasOpen) return undefined;
        returnFocusRef.current = isSearchPage ? searchReturnElement(searchReturnPath) : document.activeElement;
        const frame = requestAnimationFrame(() => {
            panelRef.current?.querySelector('input:not(:disabled), textarea:not(:disabled), button:not(:disabled), [href]')?.focus();
        });
        return () => cancelAnimationFrame(frame);
    }, [panelOpen, isSearchPage, searchReturnPath]);

    const keepFocusInside = (event) => {
        // 사진/신고 등 React 포털의 키 입력은 뒤쪽 패널을 닫거나 포커스를 가두지 않는다.
        if (event.defaultPrevented || !event.currentTarget.contains(event.target)) return;
        if (event.key === 'Escape') {
            event.preventDefault();
            closePanel();
            return;
        }
        if (event.key !== 'Tab') return;
        const focusable = [...(panelRef.current?.querySelectorAll(
            'button:not(:disabled), input:not(:disabled):not([type="hidden"]), textarea:not(:disabled), select:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])') ?? [])]
            .filter((element) => !element.closest('[hidden], [inert], [aria-hidden="true"]'));
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable.at(-1);
        if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first.focus();
        }
    };

    if (!user || isSearchPage && !searchPanelAllowed) return null;

    if (isMessagesPage) return null;

    return (
        <>
            {panelVisible && (
                <div
                    ref={panelRef}
                    className={`reserve-messenger-panel-shell reserve-chat-panel${view === 'home' ? ' is-home' : ''}${open ? '' : ' is-closing'}`}
                    inert={!open || undefined}
                    onAnimationEnd={handleAnimationEnd}
                    onKeyDown={keepFocusInside}
                    role="dialog"
                    aria-modal="false"
                    aria-label="메시지"
                >
                    <button
                        type="button"
                        className="reserve-chat-close reserve-messenger-shell-close"
                        onClick={closePanel}
                        aria-label="메시지 닫기"
                    >
                        <CloseOutlined />
                    </button>
                    <MessengerPanelBody coverImageSrc={coverImageSrc} onFollowTitle={followTitle} />
                </div>
            )}
            {!isSearchPage && <div className="reserve-messenger-launcher-wrap"
                style={isMobile && !open && launcherObstructed ? { visibility: 'hidden' } : undefined}>
                <Badge count={unreadCount} offset={[-4, 4]}
                    styles={{ indicator: { background: 'var(--reserve-messenger-unread-bg)', color: 'var(--c-error-fg)' } }}>
                    <Tooltip title={!isMobile && open ? '메시지 창 닫기' : `${messagesLabel} 열기`}><button
                        ref={launcherRef}
                        type="button"
                        className={`reserve-chat-launcher reserve-messenger-launcher${!isMobile && open ? ' is-open' : ''}`}
                        onClick={() => openMessages({ toggle: true })}
                        aria-label={!isMobile && open ? '메시지 창 닫기' : `${messagesLabel} 열기`}
                        aria-expanded={!isMobile && open}
                    >
                        <MessengerLauncherVisual isOpen={!isMobile && open} imageSrc={launcherImageSrc} />
                    </button></Tooltip>
                </Badge>
            </div>}
        </>
    );
};

MessengerShell.propTypes = { launcherImageSrc: PropTypes.string, coverImageSrc: PropTypes.string };

export default MessengerShell;
