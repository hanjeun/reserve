import { useEffect, useLayoutEffect, useRef } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';
import { discoveryScrollPosition, rememberDiscoveryLocation } from '../utils/discoveryNavigation';
import { STORE_DETAIL_PATH } from '../utils/storePublicAddress';
import { isReviewDetail, rememberReviewDeparture, savedReviewPosition } from '../utils/storeReviewNavigation';

const PAGE_LOADING = '.reserve-route-skeleton, .reserve-skeleton-block:not(.reserve-skeleton-block--local)';
const RESTORE_WAIT_MS = 8000;
const isMessagesPath = pathname => /^\/messages\/?$/.test(pathname);
const isProfilePath = pathname => /^\/(?:profile(?:\/[^/]+)?|feed\/u\/[^/]+)\/?$/.test(pathname ?? '');
const isListPath = pathname => isProfilePath(pathname)
    || /^\/(?:my-reservations|my-stores|business|admin|drafts|feed\/notifications)\/?$/.test(pathname);
const isStoreSource = location => !location.hash && /^\/(?:benefits|feed\/posts|reservation-notice)\/[^/]+\/?$/.test(location.pathname);
const currentPosition = () => ({ left: window.scrollX, top: window.scrollY });
const scrollInstantly = position => window.scrollTo({ ...position, behavior: 'instant' });
const maxScrollTop = () => Math.max(0, Math.max(document.documentElement.scrollHeight, document.body.scrollHeight) - window.innerHeight);
const bookingLink = 'a.reserve-booking-store-link';

// 진입 모션의 transform은 제외하고 사진 비율에 따라 달라지는 제목의 문서 위치만 비교해요.
function layoutTop(element) {
    let top = 0;
    for (let node = element; node; node = node.offsetParent) top += node.offsetTop;
    return top;
}

function bookingPosition(content, anchor) {
    if (!anchor) return null;
    const link = [...content.querySelectorAll(bookingLink)].find(item =>
        item.closest('[data-list-item-id]')?.dataset.listItemId === anchor.id && item.getClientRects().length);
    // 브라우저 바가 접혀 화면이 길어져도 마지막 예약에서 복귀를 기다리지 않아요.
    return link ? { left: anchor.left, top: Math.min(maxScrollTop(), Math.max(0, layoutTop(link) - anchor.offset)) } : null;
}

/* 같은 주소를 새로 열 때 이전 방문 위치를 재사용하지 않아요. */
function ScrollToTop() {
    const location = useLocation();
    const navigationType = useNavigationType();
    const current = useRef(null);
    const position = useRef(currentPosition());
    const restoring = useRef(false);
    const returnPositions = useRef(new Map());
    const booking = useRef(null);
    const messengerReturn = useRef(null);
    const profileReturn = useRef(null);

    useEffect(() => {
        if (!/^\/(?:my-reservations|business|admin)\/?$/.test(location.pathname)) return undefined;
        const rememberTitle = event => {
            if (event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
            const link = event.target instanceof Element ? event.target.closest(bookingLink) : null;
            const id = link?.closest('[data-list-item-id]')?.dataset.listItemId;
            if (id) position.current = currentPosition();
            booking.current = id ? { id, left: window.scrollX, offset: layoutTop(link) - window.scrollY } : null;
        };
        document.addEventListener('click', rememberTitle, true);
        return () => document.removeEventListener('click', rememberTitle, true);
    }, [location.pathname]);

    useEffect(() => {
        const previousRestoration = window.history.scrollRestoration;
        window.history.scrollRestoration = 'manual';
        const onScroll = () => {
            if (restoring.current || document.documentElement.dataset.reserveModalOpen === 'true') return;
            position.current = currentPosition();
        };
        const onPageHide = () => {
            if (current.current && !restoring.current) rememberDiscoveryLocation(current.current, position.current);
        };
        window.addEventListener('scroll', onScroll, { passive: true });
        window.addEventListener('pagehide', onPageHide);
        return () => {
            onPageHide();
            window.removeEventListener('scroll', onScroll);
            window.removeEventListener('pagehide', onPageHide);
            window.history.scrollRestoration = previousRestoration;
        };
    }, []);

    useLayoutEffect(() => {
        const previous = current.current;
        if (previous && !restoring.current) rememberDiscoveryLocation(previous, position.current);
        const entries = returnPositions.current;
        const changingPage = previous && previous.pathname !== location.pathname;
        const toStore = STORE_DETAIL_PATH.test(location.pathname);
        if (changingPage && (isListPath(previous.pathname) || (toStore && isStoreSource(previous)))) {
            entries.delete(previous.key);
            if (entries.size >= 32) entries.delete(entries.keys().next().value);
            entries.set(previous.key, { position: position.current, anchor: toStore ? booking.current : null });
        }
        booking.current = null;
        const returnEntry = changingPage && navigationType === 'POP' ? entries.get(location.key) : null;
        if (returnEntry) entries.delete(location.key);
        current.current = location;
        if (STORE_DETAIL_PATH.test(previous?.pathname ?? '') && isProfilePath(location.pathname)) {
            profileReturn.current = { key: previous.key, ...position.current };
        }
        let origin = null;
        if (isProfilePath(previous?.pathname)) origin = profileReturn.current;
        else if (/^\/search\/?$/.test(previous?.pathname ?? '') && previous.state?.searchEntry === true) {
            origin = previous.state.searchOrigin;
        }
        const returningToOrigin = origin?.key === location.key && Number.isFinite(origin.left) && Number.isFinite(origin.top);
        const reviewTrip = rememberReviewDeparture(previous, location, position.current);
        const reviewReturn = reviewTrip && navigationType === 'POP' ? savedReviewPosition(location) : null;
        let saved = reviewReturn ?? (returningToOrigin ? { left: Math.max(0, origin.left), top: Math.max(0, origin.top) }
            : returnEntry?.position ?? discoveryScrollPosition(location));
        if (isMessagesPath(location.pathname)) {
            if (previous && !isMessagesPath(previous.pathname)) {
                messengerReturn.current = { key: previous.key, position: { ...position.current } };
            }
        } else if (previous && isMessagesPath(previous.pathname)) {
            if (messengerReturn.current?.key === location.key) {
                saved = messengerReturn.current.position;
            }
            messengerReturn.current = null;
        }
        rememberDiscoveryLocation(location);

        // 필터·쿼리 변경은 기존 화면의 스크롤 처리를 따른다.
        if (previous?.pathname === location.pathname && !reviewReturn && (!reviewTrip || isReviewDetail(location))) {
            position.current = currentPosition();
            restoring.current = false;
            return undefined;
        }
        if (!saved || (saved.top === 0 && saved.left === 0)) {
            position.current = { left: 0, top: 0 };
            restoring.current = false;
            scrollInstantly(position.current);
            return undefined;
        }

        restoring.current = true;
        position.current = saved;
        const deadline = Date.now() + RESTORE_WAIT_MS;
        let finished = false;
        let frame = 0;
        let pollTimer = 0;
        let readyFrames = 0;
        let mutationObserver;
        let resizeObserver;
        const content = document.querySelector('.ant-layout-content') ?? document.body;
        const isLoading = () => [...content.querySelectorAll(PAGE_LOADING)]
            .some(element => element.getClientRects().length);
        const target = () => bookingPosition(content, returnEntry?.anchor) ?? saved;
        const hasScrollRoom = () => maxScrollTop() >= saved.top - 1 || Boolean(bookingPosition(content, returnEntry?.anchor));
        const stop = () => {
            finished = true;
            cancelAnimationFrame(frame);
            window.clearTimeout(pollTimer);
            mutationObserver?.disconnect();
            resizeObserver?.disconnect();
            window.removeEventListener('wheel', interrupt);
            window.removeEventListener('touchstart', interrupt);
            window.removeEventListener('pointerdown', interrupt);
            window.removeEventListener('keydown', onKeyDown);
            restoring.current = false;
        };
        const finish = () => {
            scrollInstantly(target());
            position.current = currentPosition();
            rememberDiscoveryLocation(location, position.current);
            if (!returnEntry?.anchor || typeof ResizeObserver === 'undefined') { stop(); return; }
            // 앞쪽 카드의 원본 비율이 늦게 확정될 때만 같은 제목을 잠시 따라가요.
            mutationObserver?.disconnect();
            resizeObserver?.disconnect();
            resizeObserver = new ResizeObserver(() => {
                if (finished) return;
                const aligned = bookingPosition(content, returnEntry.anchor);
                if (aligned && Math.abs(aligned.top - window.scrollY) > 1) {
                    scrollInstantly(aligned);
                    position.current = currentPosition();
                }
            });
            resizeObserver.observe(content);
            restoring.current = false;
            pollTimer = window.setTimeout(stop, 3000);
        };
        const interrupt = () => {
            stop();
            position.current = currentPosition();
        };
        const onKeyDown = event => {
            if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' ', 'Tab'].includes(event.key)) interrupt();
        };
        const check = () => {
            if (finished) return;
            const loading = isLoading();
            readyFrames = loading ? 0 : readyFrames + 1;
            if (readyFrames >= 2 && hasScrollRoom()) { finish(); return; }
            if (Date.now() >= deadline) {
                // 로딩 중인 짧은 골격의 높이로 저장한 복귀 위치를 덮지 않는다.
                if (!loading) finish();
                else stop();
                return;
            }
            if (!loading && readyFrames < 2) frame = requestAnimationFrame(check);
            else pollTimer = window.setTimeout(schedule, 100);
        };
        const schedule = () => {
            if (finished) return;
            cancelAnimationFrame(frame);
            window.clearTimeout(pollTimer);
            frame = requestAnimationFrame(check);
        };
        window.addEventListener('wheel', interrupt, { passive: true });
        window.addEventListener('touchstart', interrupt, { passive: true });
        window.addEventListener('pointerdown', interrupt, { passive: true });
        window.addEventListener('keydown', onKeyDown);
        // 준비된 목록과 스와이프로 미리 본 탭은 첫 페인트 전에 위치를 맞춰요.
        const swiped = navigationType === 'PUSH' && location.state?.reserveRouteMotion === 'swipe-settled';
        if ((returnEntry || swiped) && !isLoading() && hasScrollRoom()) {
            finish();
            return stop;
        }
        if (typeof MutationObserver !== 'undefined') {
            mutationObserver = new MutationObserver(schedule);
            mutationObserver.observe(content, { childList: true, subtree: true, attributes: true,
                attributeFilter: ['class', 'aria-busy', 'data-skeleton-shown'] });
        }
        if (typeof ResizeObserver !== 'undefined') {
            resizeObserver = new ResizeObserver(schedule);
            resizeObserver.observe(content);
        }
        frame = requestAnimationFrame(check);
        return stop;
    }, [location, navigationType]);

    return null;
}

export default ScrollToTop;
