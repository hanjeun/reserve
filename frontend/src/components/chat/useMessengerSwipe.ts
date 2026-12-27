import { useLayoutEffect, type RefObject } from 'react';
import { breakpoints } from '../../styles/tokens';

const EDGE = 24;
const INPUT = 'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]';
const PROTECTED = [
    INPUT, 'button', 'a', 'label', '[role="button"]', '[role="slider"]', '[role="combobox"]', '[inert]',
    '[data-discovery-swipe-ignore]', '.ant-select', '.reserve-messenger-composer-wrap', '.reserve-messenger-footer',
    '.reserve-chat-bubble-group', '.reserve-chat-message-meta', '.reserve-chat-message-bubble', '.reserve-chat-image-message',
    '.reserve-chat-file-download', '.reserve-messenger-ai-answer', '.reserve-photo-preview-trigger',
].join(',');

function blocked(root: HTMLElement) {
    if (window.innerWidth >= breakpoints.tablet || document.hidden || document.activeElement?.matches(INPUT)
        || window.getSelection()?.toString() || Math.abs((window.visualViewport?.scale ?? 1) - 1) >= 0.01) return true;
    if (document.documentElement.dataset.reserveModalOpen || document.querySelector('.ant-drawer-open')
        || root.querySelector('[aria-haspopup][aria-expanded="true"], .reserve-chat-message-actions[aria-expanded="true"], .ant-select-open')) return true;
    return [...document.querySelectorAll('[role="dialog"][aria-modal="true"], .ant-image-preview')]
        .some(element => element.getClientRects().length && getComputedStyle(element).visibility !== 'hidden');
}

function swipeActions(root: HTMLElement, target: Element) {
    if (target.closest(PROTECTED)) return null;
    for (let node: Element | null = target; node && node !== root; node = node.parentElement) {
        if (node.scrollWidth <= node.clientWidth + 2) continue;
        const style = getComputedStyle(node);
        if (/auto|scroll/.test(style.overflowX) || style.scrollSnapType?.startsWith('x')) return null;
    }
    // 대화방은 여백에서만 시작해 답장·길게 누르기·첨부 조작을 보존해요.
    const body = target.closest('.reserve-messenger-thread-body');
    if (body) {
        if (target !== body && !target.matches('.reserve-chat-message-row, [role="log"], .reserve-messenger-ai-turn, .reserve-messenger-ai-welcome')) return null;
        const back = body.parentElement?.querySelector<HTMLButtonElement>(':scope > .reserve-messenger-thread-heading > .reserve-messenger-mobile-back');
        return back ? { right: back, left: null } : null;
    }
    const active = root.querySelector(':scope > .reserve-messenger-footer > [aria-current="page"]');
    return active ? { right: active.previousElementSibling, left: active.nextElementSibling } : null;
}

type Gesture = {
    id: number; x: number; y: number; at: number; horizontal: boolean;
    right: Element | null; left: Element | null;
};

export default function useMessengerSwipe(screen: RefObject<HTMLElement | null>, enabled: boolean, identity: string, screenKey: string) {
    useLayoutEffect(() => {
        const root = screen.current;
        if (!enabled || !root) return;
        const controller = new window.AbortController();
        const passive = { passive: true, signal: controller.signal };
        let gesture: Gesture | null = null;
        const cancel = () => { gesture = null; };
        document.addEventListener('touchstart', event => {
            cancel();
            const target = event.target;
            if (event.touches.length !== 1 || !(target instanceof Element) || !root.contains(target)) return;
            const point = event.touches[0];
            if (point.clientX <= EDGE || point.clientX >= window.innerWidth - EDGE || blocked(root)) return;
            const actions = swipeActions(root, target);
            if (actions) gesture = { ...actions, id: point.identifier, x: point.clientX, y: point.clientY, at: event.timeStamp, horizontal: false };
        }, { ...passive, capture: true });
        root.addEventListener('touchmove', event => {
            if (!gesture) return;
            const point = event.touches[0];
            if (event.touches.length !== 1 || point.identifier !== gesture.id || !event.cancelable || event.defaultPrevented) return cancel();
            const dx = point.clientX - gesture.x;
            const dy = Math.abs(point.clientY - gesture.y);
            if (!gesture.horizontal) {
                if (dy >= 10 && Math.abs(dx) <= dy * 1.5) return cancel();
                if (Math.abs(dx) < 12 + dy * 1.5) return;
                if (!(dx > 0 ? gesture.right : gesture.left)) return cancel();
                gesture.horizontal = true;
            }
            event.preventDefault();
        }, { passive: false, signal: controller.signal });
        root.addEventListener('touchend', event => {
            const start = gesture;
            cancel();
            const point = event.changedTouches[0];
            if (!start?.horizontal || event.touches.length || point?.identifier !== start.id || event.defaultPrevented || blocked(root)) return;
            const dx = point.clientX - start.x;
            const distance = Math.abs(dx);
            const duration = Math.max(1, event.timeStamp - start.at);
            const threshold = Math.max(56, Math.min(94, (root.clientWidth || window.innerWidth) * 0.2));
            const flick = distance >= 28 && duration <= 250 && distance / duration >= 0.45;
            if (distance <= Math.abs(point.clientY - start.y) * 1.5 || (distance < threshold && !flick)) return;
            const action = dx > 0 ? start.right : start.left;
            // 열린 경로마다 다른 복귀 처리와 포커스·모션은 기존 버튼에 맡겨요.
            if (action instanceof HTMLButtonElement && root.contains(action) && !action.disabled && !action.closest('[inert]')) action.click();
        }, passive);
        root.addEventListener('touchcancel', cancel, passive);
        root.addEventListener('scroll', cancel, { ...passive, capture: true });
        document.addEventListener('visibilitychange', cancel, passive);
        window.addEventListener('blur', cancel, passive);
        return () => controller.abort();
    }, [screen, enabled, identity, screenKey]);
}
