import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import MessengerContent from '../../components/chat/MessengerContent';
import { MESSENGER_ROUTE_CLOSE_EVENT } from '../../components/chat/messengerRouteTransition';
import { useDocumentEntry, useSkeletonShown } from '../../components/layout/loadingPresentation';
import useDocumentTitle from '../../hooks/useDocumentTitle';
import useGoBack from '../../hooks/useGoBack';
import { useWindowWidth } from '../../hooks';
import useMessengerStore from '../../store/useMessengerStore';
import useAuthStore from '../../store/useAuthStore';
import { parseSearchMessageTarget, positiveSearchId } from '../../utils/searchResults';
import { breakpoints } from '../../styles/tokens';

const EXIT_FALLBACK_MS = 360;

function messageTarget(params, role) {
    if (!params.has('directRoomId')) return parseSearchMessageTarget(params, role);
    if (params.getAll('directRoomId').length !== 1 || ['storeId', 'ownerRoomId', 'kind'].some(key => params.has(key))) return null;
    const roomId = positiveSearchId(params.get('directRoomId'));
    return roomId ? { kind: 'direct', roomId } : null;
}

const MessagesPage = () => {
    useDocumentTitle('메시지');
    const [params] = useSearchParams();
    const goBack = useGoBack('/');
    const width = useWindowWidth();
    const openPanel = useMessengerStore((state) => state.openPanel);
    const openStore = useMessengerStore((state) => state.openStore);
    const openSupport = useMessengerStore((state) => state.openSupport);
    const openOwnerRoom = useMessengerStore((state) => state.openOwnerRoom);
    const userRole = useAuthStore(state => state.user?.role);
    const initialSelection = messageTarget(params, userRole);
    const skeletonShown = useSkeletonShown();
    const documentEntry = useDocumentEntry();
    const [entryRequested] = useState(() => !skeletonShown && !documentEntry);
    const animateEntry = entryRequested && !documentEntry;
    const [closing, setClosing] = useState(null);
    const pageRef = useRef(null);
    const completedRef = useRef(false);
    const navigate = useNavigate();
    const handOffToDesktopPanel = width >= breakpoints.tablet;

    // /messages는 모바일 전용 경로다. 창 복원·직접 주소·새로고침으로 PC에서 이 경로에
    // 들어와도 빈 바탕의 단독 채팅 화면을 남기지 않고 원래 화면의 데스크톱 패널로 넘긴다.
    useEffect(() => {
        if (!handOffToDesktopPanel || completedRef.current) return;
        completedRef.current = true;
        const target = messageTarget(params, userRole);
        if (target?.kind === 'store') openStore(target.storeId);
        else if (target?.kind === 'owner') openOwnerRoom(target.roomId);
        else if (target?.kind === 'direct') {
            useMessengerStore.getState().select(target);
            useMessengerStore.setState({ open: true });
        }
        else if (target?.kind === 'support') openSupport();
        else openPanel();
        goBack();
    }, [goBack, handOffToDesktopPanel, openPanel, openStore, openOwnerRoom, openSupport, params, userRole]);

    const finishClose = useCallback(() => {
        if (completedRef.current || !closing) return;
        completedRef.current = true;
        if (closing.to) navigate(closing.to, closing.followTitle ? { state: { reserveRouteMotion: 'from-right' } } : undefined);
        else goBack();
    }, [closing, goBack, navigate]);
    const requestClose = useCallback((to, followTitle = false) => {
        if (completedRef.current) return;
        // 닫히는 본문의 포커스를 해제한 뒤 상호작용을 막아요.
        const focused = document.activeElement;
        if (pageRef.current?.contains(focused)) focused.blur();
        // 제목을 누른 경우에만 현재 화면을 모바일 메시지 버튼 크기로 축소해요.
        const page = pageRef.current;
        const scale = followTitle && page?.clientWidth && page.clientHeight
            ? `${48 / page.clientWidth}, ${48 / page.clientHeight}` : null;
        setClosing(previous => previous ?? { to, followTitle, scale });
    }, []);

    useEffect(() => {
        const handleRouteClose = (event) => {
            event.preventDefault();
            requestClose(event.detail?.to);
        };
        window.addEventListener(MESSENGER_ROUTE_CLOSE_EVENT, handleRouteClose);
        return () => window.removeEventListener(MESSENGER_ROUTE_CLOSE_EVENT, handleRouteClose);
    }, [requestClose]);

    // reduced-motion 또는 백그라운드 탭처럼 animationend가 생략되는 경우에도 닫기를 끝낸다.
    useEffect(() => {
        if (!closing) return undefined;
        const timer = setTimeout(finishClose, EXIT_FALLBACK_MS);
        return () => clearTimeout(timer);
    }, [closing, finishClose]);

    if (handOffToDesktopPanel) return null;

    return (
        <div
            ref={pageRef}
            data-close-to-launcher={closing?.followTitle || undefined}
            style={closing?.scale ? { '--reserve-launcher-scale': closing.scale } : undefined}
            className={`reserve-messages-page reserve-messages-route${closing ? ' is-closing' : animateEntry ? ' is-opening' : ''}`}
            onAnimationEnd={(event) => {
                if (event.target === event.currentTarget && closing
                    && (!event.animationName || event.animationName === 'reserve-messages-route-out'
                        || event.animationName === 'reserve-chat-out')) finishClose();
            }}
            inert={closing ? true : undefined}
        >
            <MessengerContent surface="page" initialSelection={initialSelection} onClose={() => requestClose()}
                onFollowTitle={to => requestClose(to, true)} />
        </div>
    );
};

export default MessagesPage;
