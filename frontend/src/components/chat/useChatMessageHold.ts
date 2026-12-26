import { useCallback, useLayoutEffect, useRef, type DOMAttributes, type PointerEvent, type Touch, type TouchEvent } from 'react';
import useAuthStore from '../../store/useAuthStore';

type Reply = (messageId: number) => void;
type GestureEvent = PointerEvent<HTMLDivElement> | TouchEvent<HTMLDivElement>;
type Contact = [point: PointerEvent<HTMLDivElement>, pointer: true] | [point: Touch, pointer: false];
type MoveContact = [point: PointerEvent<HTMLDivElement>, pointer: true] | [point: Touch | null, pointer: false];
type Coordinates = Pick<Touch, 'clientX' | 'clientY'>;
type Hold = NonNullable<ReturnType<typeof messageSurface>> & {
    pointer: boolean; id: number; x: number; y: number; at: number; revision: number;
    mode: 'pending' | 'menu' | 'reply'; timer?: ReturnType<typeof setTimeout>; listeners: AbortController;
    scrollport: Element | null; scrollTop?: number;
};

const HOLD_MS = 500;
const MOVE_PX = 10;
const REPLY_PX = 54;
const SURFACE = '.reserve-chat-message-bubble, .reserve-chat-image-message, .reserve-chat-file-download';
const MENU_BUTTON = '.reserve-chat-message-meta > button.reserve-chat-message-actions';
const openMenu = (list: HTMLDivElement, button?: HTMLButtonElement | null) => {
    if (!button || button.disabled || button.getAttribute('aria-expanded') === 'true') return;
    list.querySelector<HTMLButtonElement>(MENU_BUTTON + '[aria-expanded="true"]')?.click();
    button.click();
};

const isNearStart = (point: Coordinates, hold: Hold) => Math.hypot(point.clientX - hold.x, point.clientY - hold.y) <= MOVE_PX;
const rightward = (point: Coordinates, hold: Hold, threshold: number) => {
    const x = point.clientX - hold.x;
    return x >= threshold && x >= Math.abs(point.clientY - hold.y) * 1.3;
};
const canDrag = (hold: Hold, onReply?: Reply): onReply is Reply => hold.row.dataset.replyable === 'true' && Boolean(onReply) && !hold.button.disabled
    && (hold.pointer || hold.x > 16);

function messageSurface(target: EventTarget, list: HTMLDivElement) {
    if (!(target instanceof Element) || target.closest('button.reserve-chat-reply-quote')) return null;
    const surface = target.closest(SURFACE);
    const row = surface?.closest<HTMLElement>('.reserve-chat-message-row');
    if (!surface || !row || !list.contains(row)) return null;
    const button = row.querySelector<HTMLButtonElement>(MENU_BUTTON);
    return button ? { surface, row, button, list } : null;
}

function isCurrent(hold: Hold) {
    return hold.list.contains(hold.row) && hold.scrollport?.scrollTop === hold.scrollTop
        && hold.revision === useAuthStore.getState().sessionRevision;
}

export default function useChatMessageHold(roomId?: number | null, onReply?: Reply): DOMAttributes<HTMLDivElement> {
    const press = useRef<Hold | null>(null);
    const suppressedClick = useRef<Element | null>(null);
    const pointerType = useRef('');
    const cancel = useCallback(() => {
        const hold = press.current;
        press.current = null;
        if (!hold) return;
        clearTimeout(hold.timer);
        hold.listeners.abort();
        hold.row.removeAttribute('data-reply-dragging');
        hold.row.style.removeProperty('--reserve-chat-reply-x');
    }, []);
    useLayoutEffect(() => {
        suppressedClick.current = null;
        return cancel;
    }, [roomId, cancel]);

    const start = (event: GestureEvent, ...[point, pointer]: Contact) => {
        const target = messageSurface(event.target, event.currentTarget);
        if (!target?.button || target.button.disabled) return;
        // 본문 글자에서 시작한 마우스 드래그는 선택에 맡긴다.
        if (pointer && (!onReply || target.row.dataset.replyable !== 'true'
            || (target.surface.matches('.reserve-chat-message-bubble') && event.target !== target.surface))) return;

        const scrollport = target.row.closest('.reserve-messenger-thread-body');
        const listeners = new window.AbortController();
        const options = { capture: true, passive: true, signal: listeners.signal };
        const hold: Hold = {
            ...target,
            pointer, id: pointer ? point.pointerId : point.identifier, x: point.clientX, y: point.clientY, at: event.timeStamp,
            mode: 'pending', timer: undefined, listeners, scrollport, scrollTop: scrollport?.scrollTop,
            revision: useAuthStore.getState().sessionRevision,
        };
        press.current = hold;
        if (pointer) {
            if (event.target instanceof Element) event.target.setPointerCapture?.(hold.id);
            if (target.surface.matches('.reserve-chat-message-bubble')) event.preventDefault();
        } else hold.timer = setTimeout(() => {
            if (press.current !== hold || hold.mode !== 'pending' || !isCurrent(hold) || hold.button.disabled) return;
            hold.mode = 'menu';
            suppressedClick.current = hold.surface;
            openMenu(hold.list, hold.button);
        }, HOLD_MS);
        window.addEventListener('scroll', cancel, options);
        // 작성창에서 사진으로 초점이 옮겨져도 드래그는 이어진다.
        window.addEventListener('blur', cancel, { signal: listeners.signal });
        document.addEventListener('visibilitychange', cancel, options);
        document.addEventListener('touchstart', next => {
            if (next.touches.length > 1) cancel();
        }, options);
    };

    const move = (...[point, pointer]: MoveContact) => {
        const hold = press.current;
        if (!hold || hold.pointer !== pointer || hold.mode === 'menu') return;
        if (!point || (pointer ? point.pointerId : point.identifier) !== hold.id || !isCurrent(hold)) {
            cancel();
            return;
        }
        if (hold.mode === 'pending') {
            if (isNearStart(point, hold)) return;
            suppressedClick.current = hold.surface;
            if (!canDrag(hold, onReply) || !rightward(point, hold, MOVE_PX)) {
                cancel();
                return;
            }
            clearTimeout(hold.timer);
            hold.mode = 'reply';
            hold.row.setAttribute('data-reply-dragging', 'true');
        }
        const distance = Math.max(0, Math.min(76, point.clientX - hold.x));
        hold.row.style.setProperty('--reserve-chat-reply-x', `${distance}px`);
    };

    const release = (event: GestureEvent, ...[point, pointer]: MoveContact) => {
        const hold = press.current;
        if (!hold || hold.pointer !== pointer) return;
        cancel();
        if (!point || (pointer ? point.pointerId : point.identifier) !== hold.id || !isCurrent(hold)) return;
        // 빠른 터치는 중간 이동 없이 손을 뗀 좌표만 전달될 수 있다.
        if (hold.mode !== 'menu' && canDrag(hold, onReply) && rightward(point, hold, REPLY_PX)) {
            suppressedClick.current = hold.surface;
            onReply(Number(hold.row.dataset.messageId));
        } else if (!pointer && hold.mode === 'pending' && isNearStart(point, hold)
            && event.timeStamp - hold.at >= HOLD_MS && !hold.button.disabled) {
            suppressedClick.current = hold.surface;
            openMenu(hold.list, hold.button);
        }
        if (suppressedClick.current === hold.surface && event.cancelable) event.preventDefault();
    };

    return {
        onTouchStart: event => {
            cancel();
            suppressedClick.current = null;
            if (event.touches.length === 1) start(event, event.touches[0], false);
        },
        onTouchMove: event => move(event.touches.length === 1 ? event.touches[0] : null, false),
        onTouchEnd: event => release(event, event.touches.length ? null : event.changedTouches[0], false),
        onTouchCancel: cancel,
        onContextMenu: event => {
            const target = messageSurface(event.target, event.currentTarget);
            if (!target?.button || target.button.disabled) return;
            event.preventDefault();
            if (!press.current && pointerType.current !== 'touch' && event.target instanceof Node && !suppressedClick.current?.contains(event.target))
                openMenu(event.currentTarget, target.button);
        },
        onPointerDownCapture: event => {
            suppressedClick.current = null;
            pointerType.current = event.pointerType;
            if (event.pointerType !== 'mouse' && event.pointerType !== 'pen') return;
            cancel();
            if (event.button === 0 && event.isPrimary && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey)
                start(event, event, true);
        },
        onPointerMove: event => { if (press.current?.pointer) move(event, true); },
        onPointerUp: event => release(event, event, true),
        onPointerCancel: event => { if (press.current?.pointer && event.pointerId === press.current.id) cancel(); },
        onLostPointerCapture: event => { if (press.current?.pointer && event.pointerId === press.current.id) cancel(); },
        onClickCapture: event => {
            if (event.detail === 0 || !(event.target instanceof Node) || !suppressedClick.current?.contains(event.target)) return;
            suppressedClick.current = null;
            event.preventDefault();
            event.stopPropagation();
        },
        onClick: event => {
            const pointer = ('pointerType' in event.nativeEvent && event.nativeEvent.pointerType) || pointerType.current;
            if (event.detail !== 1 || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey
                || (pointer ? pointer !== 'mouse' : !window.matchMedia?.('(hover: hover) and (pointer: fine)').matches)) return;
            const bubble = event.target instanceof Element && event.target.closest('.reserve-chat-message-bubble');
            if (!bubble) return;
            const selection = window.getSelection();
            if (selection && !selection.isCollapsed && selection.containsNode(bubble, true)) return;
            openMenu(event.currentTarget, bubble.closest('.reserve-chat-message-row')?.querySelector<HTMLButtonElement>(MENU_BUTTON));
        },
    };
}
