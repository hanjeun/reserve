import { useEffect } from 'react';

const MODAL_SELECTOR = '[role="dialog"][aria-modal="true"], .ant-image-preview';
const POPUP_SELECTOR = '.ant-select-dropdown, .ant-picker-dropdown, .ant-dropdown, .ant-cascader-dropdown';
const KEEP_PAGE_LAYOUT = '.reserve-modal-keep-page-layout';
const BODY_PROPERTIES = ['position', 'top', 'left', 'right'];
const pageIdentity = () => window.location.pathname + window.location.search;
const isVisible = (element: Element) => element.getClientRects().length > 0 && getComputedStyle(element).visibility !== 'hidden';

const hasScrollRoom = (position: number, maximum: number, delta: number) => delta < 0 ? position < maximum - 1 : position > 1;

const canScroll = (target: Element, boundary: Element, deltaX: number, deltaY: number) => {
    const vertical = Math.abs(deltaY) >= Math.abs(deltaX);
    for (let element: Element | null = target; element && boundary.contains(element); element = element.parentElement) {
        const style = getComputedStyle(element);
        const overflow = vertical ? style.overflowY : style.overflowX;
        const position = vertical ? element.scrollTop : element.scrollLeft;
        const maximum = vertical ? element.scrollHeight - element.clientHeight : element.scrollWidth - element.clientWidth;
        const delta = vertical ? deltaY : deltaX;
        if (/auto|scroll/.test(overflow) && maximum > 1
            && hasScrollRoom(position, maximum, delta)) return true;
        if (element === boundary) break;
    }
    return false;
};

/* 중첩 모달의 마지막 닫힘까지 배경 페이지 위치를 고정한다. */
export default function useModalScrollLock() {
    useEffect(() => {
        const body = document.body;
        const html = document.documentElement;
        const webKit = globalThis.CSS?.supports?.('-webkit-touch-callout', 'none');
        let saved: { x: number; y: number; page: string; styles: [property: string, value: string, priority: string][] | null } | null = null;
        let touch: { x: number; y: number } | null = null;
        let dialogs: Element[] = [];

        const release = () => {
            if (!saved) return;
            document.removeEventListener('wheel', onWheel, active);
            for (const [property, value, priority] of saved.styles ?? []) {
                if (value) body.style.setProperty(property, value, priority);
                else body.style.removeProperty(property);
            }
            delete html.dataset.reserveModalOpen;
            const samePage = saved.page === pageIdentity();
            if (saved.styles || samePage && (window.scrollX !== saved.x || window.scrollY !== saved.y)) {
                const position = samePage ? saved : { x: 0, y: 0 };
                window.scrollTo({ left: position.x, top: position.y, behavior: 'instant' });
            }
            saved = null;
            touch = null;
            document.dispatchEvent(new CustomEvent('reserve:modal-unlocked'));
        };

        const sync = () => {
            dialogs = [...document.querySelectorAll(MODAL_SELECTOR)].filter(isVisible);
            if (!dialogs.length) { release(); return; }
            if (!saved) {
                saved = { x: window.scrollX, y: Math.max(0, window.scrollY), page: pageIdentity(), styles: null };
                html.dataset.reserveModalOpen = 'true';
            }
            // iOS에서 body를 고정하면 접힌 브라우저 도구 막대 높이만큼 빈칸이 남을 수 있어요.
            if (saved.styles) return;
            if (dialogs.every(dialog => dialog.closest(KEEP_PAGE_LAYOUT) || (webKit && dialog.matches('.ant-image-preview')))) {
                document.addEventListener('wheel', onWheel, active);
                return;
            }
            document.removeEventListener('wheel', onWheel, active);
            saved.styles = BODY_PROPERTIES.map(property => [property, body.style.getPropertyValue(property), body.style.getPropertyPriority(property)]);
            // overflow와 스크롤바 보정은 AntD가 관리한다.
            body.style.position = 'fixed';
            body.style.top = `${-saved.y}px`;
            body.style.left = `${-saved.x}px`;
            body.style.right = '0';
        };

        const onTouchStart = (event: TouchEvent) => {
            const point = event.touches[0];
            touch = point && event.touches.length === 1 ? { x: point.clientX, y: point.clientY } : null;
        };
        const onTouchMove = (event: TouchEvent) => {
            if (!saved || !touch || event.touches.length !== 1 || !event.cancelable || event.defaultPrevented) return;
            const point = event.touches[0];
            const deltaX = point.clientX - touch.x;
            const deltaY = point.clientY - touch.y;
            touch = { x: point.clientX, y: point.clientY };
            containScroll(event, deltaX, deltaY);
        };
        const onWheel = (event: WheelEvent) => {
            if (!saved || saved.styles || event.ctrlKey || !event.cancelable || event.defaultPrevented) return;
            containScroll(event, -event.deltaX, -event.deltaY);
        };
        const containScroll = (event: TouchEvent | WheelEvent, deltaX: number, deltaY: number) => {
            if (!deltaX && !deltaY) return;
            const target = event.target instanceof Element ? event.target : (event.target as Node | null)?.parentElement;
            if (!target) { event.preventDefault(); return; }
            const dialog = dialogs.find(element => element.contains(target));
            // 사진 확대·이동은 AntD에 맡기고 고정된 배경 페이지만 보호한다.
            if (dialog && (dialog.matches('.ant-image-preview') || target.closest('input[type="range"]'))) return;
            const popup = target.closest(POPUP_SELECTOR);
            const boundary = dialog?.closest('.ant-modal-wrap') ?? dialog ?? popup;
            if (!boundary || !canScroll(target, boundary, deltaX, deltaY)) event.preventDefault();
        };

        const observer = new MutationObserver(sync);
        observer.observe(body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style', 'aria-modal'] });
        const passive = { capture: true, passive: true };
        const active = { capture: true, passive: false };
        document.addEventListener('touchstart', onTouchStart, passive);
        document.addEventListener('touchmove', onTouchMove, active);
        sync();
        return () => {
            observer.disconnect();
            document.removeEventListener('touchstart', onTouchStart, passive);
            document.removeEventListener('touchmove', onTouchMove, active);
            release();
        };
    }, []);
}
