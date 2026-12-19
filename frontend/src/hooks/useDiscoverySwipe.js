import { useLayoutEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { DISCOVERY_NAV_ITEMS, isDiscoveryRootPath } from '../constants/discovery';
import { discoveryPath, discoveryTabDestination, rememberDiscoveryLocation } from '../utils/discoveryNavigation';
import { clearRouteEntryMotion } from '../components/layout/routeEntryMotion';

const EDGE_PX = 24;
const AXIS_LOCK_PX = 10;
const TOUCH_LOCK_PX = 12;
const SETTLE_MS = 180;
const DRAGGING = 'reserve-discovery-swipe-dragging';
const SETTLING = 'reserve-discovery-swipe-settling';
const OFFSET = '--reserve-discovery-swipe-x';
const NEIGHBOR = '[data-discovery-swipe-neighbor]';
const SWIPE_LINKS = 'a:is(.reserve-store-card-hit, .reserve-store-list-row-link, .reserve-discovery-shortcut)[href]';
const PROTECTED_TARGETS = [
    'button', 'input', 'textarea', 'select', 'label', '[contenteditable]:not([contenteditable="false"])',
    '[role="button"]', '[role="textbox"]', '[role="combobox"]', '[role="slider"]',
    '[role="dialog"]', '[role="grid"]', '[role="gridcell"]', '[data-discovery-swipe-ignore]',
    '.ant-select', '.ant-picker', '.ant-slider', '.ant-tabs-nav', '.ant-carousel', '.slick-slider',
    '.reserve-chat-panel', '.reserve-messenger-thread', '.reserve-messenger-panel-shell',
    '[class*="reserve-form-cal"]', '[class*="reserve-cal-"]', '.reserve-time-parts', '.reserve-time-wheels',
    '.ant-picker-panel', '.reserve-region-sheet-root',
].join(',');
const swipeViewport = () => window.innerWidth <= 767
    && (!window.visualViewport || Math.abs(window.visualViewport.scale - 1) < 0.01);

function hasOpenOverlay() {
    return [...document.querySelectorAll('[role="dialog"], .ant-drawer-open, .reserve-messenger-panel-shell')]
        .some(element => !element.closest(NEIGHBOR) && element.getClientRects().length && getComputedStyle(element).visibility !== 'hidden');
}

function isProtectedTarget(target, content) {
    const element = target instanceof Element ? target : target?.parentElement;
    if (!element || !content.contains(element) || element.closest(PROTECTED_TARGETS)) return true;
    const link = element.closest('a, [role="link"]');
    if (link && !link.matches(SWIPE_LINKS)) return true;
    // 가로 목록·캐러셀은 첫 항목·마지막 항목에서도 자체 제스처를 사용한다.
    for (let ancestor = element; ancestor && ancestor !== content; ancestor = ancestor.parentElement) {
        if (ancestor.scrollWidth <= ancestor.clientWidth + 2) continue;
        const style = getComputedStyle(ancestor);
        if (/auto|scroll/.test(style.overflowX) || style.scrollSnapType?.startsWith('x')) return true;
    }
    return false;
}

export default function useDiscoverySwipe(contentRef, viewportRef) {
    const location = useLocation();
    const navigate = useNavigate();
    const suppressClickUntil = useRef(0);
    const [neighbor, setNeighbor] = useState(null);

    useLayoutEffect(() => {
        const content = contentRef.current;
        if (!content || !isDiscoveryRootPath(location.pathname, location.search)) return undefined;
        const index = DISCOVERY_NAV_ITEMS.findIndex(item => item.to === discoveryPath(location.pathname));
        const nav = content.previousElementSibling?.matches('.reserve-discovery-top-nav') ? content.previousElementSibling : null;
        const footer = content.parentElement?.querySelector(':scope > .reserve-app-footer');
        const surfaces = footer ? [content, footer] : [content];
        const setOffset = distance => {
            for (const element of surfaces) element.style.setProperty(OFFSET, `${distance}px`);
        };
        const adjacent = dx => dx && DISCOVERY_NAV_ITEMS[index + (dx < 0 ? 1 : -1)];
        const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)');
        const unavailable = () => !swipeViewport() || hasOpenOverlay();
        let gesture = null;
        let side = null;
        let offset = 0;
        let frame = 0;
        let settleTimer = 0;
        let onSettled;
        let committing = false;
        let indicatorStep = 0;

        // 탭 간 거리만 측정하고, 이후 프레임은 본문과 같은 이동 비율을 써요.
        const moveIndicator = (distance, settling = false) => {
            if (!nav) return;
            const phase = settling ? 'settling' : 'dragging';
            if (nav.dataset.swipe !== phase) nav.dataset.swipe = phase;
            nav.style.setProperty('--reserve-nav-swipe-x', `${Math.abs(distance) * indicatorStep}px`);
        };

        const resetMotion = () => {
            cancelAnimationFrame(frame);
            clearTimeout(settleTimer);
            frame = settleTimer = 0;
            onSettled = undefined;
            for (const element of surfaces) {
                element.classList.remove(DRAGGING, SETTLING);
                element.style.removeProperty(OFFSET);
            }
            if (nav) {
                delete nav.dataset.swipe;
                nav.style.removeProperty('--reserve-nav-swipe-x');
            }
            indicatorStep = 0;
        };
        const clearMotion = () => {
            resetMotion();
            if (side) setNeighbor(null);
            side = null;
        };
        const showNeighbor = (destination, dx, width) => {
            const nextSide = destination ? (dx < 0 ? 'next' : 'previous') : null;
            if (side === nextSide) return;
            if (side) setOffset(0);
            side = nextSide;
            indicatorStep = 0;
            if (!side) { setNeighbor(null); return; }
            const top = content.getBoundingClientRect().top;
            const navBottom = nav?.getBoundingClientRect().bottom ?? 0;
            const from = nav?.querySelector('[aria-current="page"]')?.getBoundingClientRect();
            const to = nav?.querySelector(`[data-discovery-tab="${destination.to}"]`)?.getBoundingClientRect();
            if (from && to) indicatorStep = (to.left - from.left + (to.width - from.width) / 2) / width;
            const visibleTop = Math.max(0, top, navBottom);
            setNeighbor({ origin: location, location: discoveryTabDestination(destination.to), side, container: content,
                top: visibleTop - top, visibleTop });
        };
        const neighborReady = () => !side || viewportRef.current?.dataset.discoverySwipeNeighbor === side;
        const paint = () => {
            frame = 0;
            // 옆 탭을 준비하는 동안에도 밑줄은 손가락을 따라가요.
            moveIndicator(offset);
            if (!neighborReady()) {
                frame = requestAnimationFrame(paint);
                return;
            }
            if (!content.classList.contains(DRAGGING)) {
                clearRouteEntryMotion(content);
                for (const element of surfaces) element.classList.add(DRAGGING);
            }
            setOffset(offset);
        };
        const finishSettle = () => {
            clearTimeout(settleTimer);
            const done = onSettled;
            onSettled = undefined;
            done?.();
        };
        const settle = (target, done) => {
            cancelAnimationFrame(frame);
            frame = 0;
            const startSettle = () => {
                frame = 0;
                for (const element of surfaces) {
                    element.classList.remove(DRAGGING);
                    element.classList.add(SETTLING);
                }
                setOffset(target);
                moveIndicator(target, true);
                onSettled = done;
                settleTimer = window.setTimeout(finishSettle, SETTLE_MS + 50);
            };
            if (content.classList.contains(DRAGGING) && neighborReady()) {
                if (content.style.getPropertyValue(OFFSET) === `${target}px`) done();
                else startSettle();
                return;
            }
            // 첫 프레임 전에 손을 떼도 옆 탭을 붙이고 손을 뗀 위치에서 정착한다.
            const paintBeforeSettle = () => {
                if (!neighborReady()) {
                    moveIndicator(offset);
                    frame = requestAnimationFrame(paintBeforeSettle);
                    return;
                }
                paint();
                frame = requestAnimationFrame(startSettle);
            };
            frame = requestAnimationFrame(paintBeforeSettle);
        };
        const cancel = () => {
            const wasDragging = gesture?.horizontal;
            gesture = null;
            if (!wasDragging) return;
            if (content.classList.contains(DRAGGING) && !reduced?.matches) settle(0, clearMotion);
            else clearMotion();
        };
        const start = (event, point, input) => {
            if (committing) return;
            cancel();
            if (input === 'mouse' && event.target instanceof HTMLImageElement && event.target.getAttribute('draggable') === 'true') return;
            if (unavailable() || isProtectedTarget(event.target, content) || window.getSelection()?.toString()) return;
            const x = point.clientX;
            if (x <= EDGE_PX || x >= window.innerWidth - EDGE_PX) return;
            clearMotion();
            gesture = {
                input, id: point.identifier ?? point.pointerId, x, y: point.clientY,
                scrollY: window.scrollY, at: event.timeStamp, viewportWidth: window.innerWidth,
                width: content.getBoundingClientRect().width || window.innerWidth, horizontal: false,
            };
        };
        const move = (event, point) => {
            const dx = point.clientX - gesture.x;
            const dy = Math.abs(point.clientY - gesture.y);
            const touch = gesture.input === 'touch';
            if (!swipeViewport() || Math.abs(window.scrollY - gesture.scrollY) > 3) { cancel(); return; }
            if (!gesture.horizontal) {
                if (touch && dy >= AXIS_LOCK_PX && Math.abs(dx) <= dy * 1.5) { cancel(); return; }
                const lockDistance = touch ? TOUCH_LOCK_PX + dy * 1.5 : Math.max(AXIS_LOCK_PX, dy * 1.25);
                if (Math.abs(dx) < lockDistance) return;
                gesture.horizontal = true;
            }
            if (!event.cancelable) { cancel(); return; }
            event.preventDefault();
            suppressClickUntil.current = Date.now() + 500;
            if (reduced?.matches) return;

            const destination = adjacent(dx);
            const width = gesture.width;
            showNeighbor(destination, dx, width);
            offset = destination ? Math.max(-width, Math.min(width, dx)) : Math.sign(dx) * Math.min(24, Math.abs(dx) * 0.18);
            if (!frame) frame = requestAnimationFrame(paint);
        };
        const end = (event, point) => {
            const { horizontal, x, at, scrollY, width } = gesture;
            const dx = point.clientX - x;
            const distance = Math.abs(dx);
            const duration = Math.max(1, event.timeStamp - at);
            const threshold = Math.max(56, Math.min(94, width * 0.2));
            const flick = distance >= 28 && duration <= 250 && distance / duration >= 0.45;
            const destination = adjacent(dx);
            if (horizontal) suppressClickUntil.current = Date.now() + 500;
            if (!horizontal || (distance < threshold && !flick)
                || !destination || unavailable() || Math.abs(window.scrollY - scrollY) > 3) { cancel(); return; }
            gesture = null;
            committing = true;
            const commit = () => {
                rememberDiscoveryLocation(location, { left: window.scrollX, top: window.scrollY });
                navigate(discoveryTabDestination(destination.to), { state: { reserveRouteMotion: 'swipe-settled' } });
            };
            if (reduced?.matches) { commit(); return; }
            showNeighbor(destination, dx, width);
            offset = Math.sign(dx) * Math.min(distance, width);
            settle(Math.sign(dx) * width, commit);
        };

        const listeners = new window.AbortController();
        const passive = { passive: true, signal: listeners.signal };
        const active = { passive: false, signal: listeners.signal };
        const capture = { capture: true, signal: listeners.signal };
        document.addEventListener('touchstart', event => {
            if (event.touches.length !== 1) { cancel(); return; }
            if (committing || !content.contains(event.target)) return;
            suppressClickUntil.current = 0;
            start(event, event.touches[0], 'touch');
        }, { ...passive, capture: true });
        content.addEventListener('touchmove', event => {
            if (gesture?.input !== 'touch') return;
            const touch = event.touches[0];
            if (event.touches.length !== 1 || touch.identifier !== gesture.id) { cancel(); return; }
            move(event, touch);
        }, active);
        content.addEventListener('touchend', event => {
            if (gesture?.input !== 'touch') return;
            const touch = [...event.changedTouches].find(item => item.identifier === gesture.id);
            if (event.touches.length || !touch) { cancel(); return; }
            end(event, touch);
        }, passive);
        content.addEventListener('touchcancel', cancel, passive);
        content.addEventListener('transitionend', event => {
            if (event.target === content && event.propertyName === 'translate') finishSettle();
        }, passive);
        content.addEventListener('pointerdown', event => {
            if (committing) return;
            suppressClickUntil.current = 0;
            if (event.pointerType === 'mouse' && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey) {
                start(event, event, 'mouse');
            }
        }, capture);
        window.addEventListener('pointermove', event => {
            if (gesture?.input !== 'mouse' || event.pointerId !== gesture.id) return;
            if (!(event.buttons & 1)) { cancel(); return; }
            move(event, event);
        }, active);
        window.addEventListener('pointerup', event => {
            if (gesture?.input === 'mouse' && event.pointerId === gesture.id) end(event, event);
        }, passive);
        // 터치에서 포인터만 취소돼도 touchmove와 touchend는 이어질 수 있다.
        window.addEventListener('pointercancel', event => {
            if (gesture?.input === 'mouse' && event.pointerId === gesture.id) cancel();
        }, passive);
        window.addEventListener('blur', cancel, passive);
        // 모바일 주소창이 접히면 높이만 변하므로 가로 이동을 이어 간다.
        window.addEventListener('resize', () => {
            if (gesture && (window.innerWidth !== gesture.viewportWidth || !swipeViewport())) cancel();
        }, passive);
        reduced?.addEventListener('change', cancel, passive);
        content.addEventListener('dragstart', event => {
            if (gesture?.input === 'mouse') event.preventDefault();
        }, capture);
        content.addEventListener('click', event => {
            if (event.detail === 0 || Date.now() > suppressClickUntil.current) return;
            suppressClickUntil.current = 0;
            event.preventDefault();
            event.stopImmediatePropagation();
        }, capture);
        return () => {
            listeners.abort();
            resetMotion();
        };
    }, [contentRef, viewportRef, location, navigate]);
    return neighbor?.origin === location ? neighbor : null;
}
