import { useEffect } from 'react';
import { isHorizontalPhotoSwipe, PHOTO_SLIDE_DURATION_MS, PHOTO_SLIDE_EASING, PHOTO_TOUCH_SLOP } from '../utils/photoPreview';

const PREVIEW_ROOT = '.ant-image-preview';
const PREVIEW_IMAGE = '.ant-image-preview-img';
const SWIPE_DISTANCE = 56;
const DRAG_LIMIT = 72;
const RETURN_DURATION_MS = 180;

const previewButton = (root, forward) => root.querySelector(`.ant-image-preview-switch-${forward ? 'next' : 'prev'}`);

const isFitted = image => {
    // AntD가 인라인에 지정한 배율을 읽어 확대 전환 중에도 입력이 섞이지 않게 한다.
    const scale = /\bscale3d\(([^,]+)/.exec(image.style.transform)?.[1];
    return scale == null || Math.abs(Number(scale)) === 1;
};

function swipeTarget(image) {
    if (!image.matches?.(PREVIEW_IMAGE) || !isFitted(image)) return null;
    const root = image.closest(PREVIEW_ROOT);
    const body = image.closest('.ant-image-preview-body');
    return body && root && previewButton(root, true) ? { image, body, root } : null;
}

export function stepImagePreview(root, forward) {
    const button = previewButton(root, forward);
    if (!button || button.disabled) return false;
    button.click();
    return true;
}

const useImagePreviewSwipe = (ownerDocument = globalThis.document) => {
    useEffect(() => {
        const view = ownerDocument?.defaultView;
        if (!view) return undefined;
        let drag = null;
        let touchImage = null;
        let motion = null;
        const reducedMotion = view.matchMedia?.('(prefers-reduced-motion: reduce)');

        const clearDrag = () => {
            drag?.body.style.removeProperty('translate');
            drag = null;
            motion?.cancel();
            motion = null;
        };

        const finishDrag = forward => {
            if (!drag) return;
            const { body, root, offset } = drag;
            clearDrag();
            const advanced = forward !== undefined && root.isConnected && stepImagePreview(root, forward);
            if ((!advanced && !offset) || !body.isConnected || reducedMotion?.matches) return;
            const from = advanced ? (forward ? 40 : -40) : offset;
            motion = body.animate?.([
                { translate: `${from}px 0px`, opacity: advanced ? 0.85 : 1 },
                { translate: '0px 0px', opacity: 1 },
            ], { duration: advanced ? PHOTO_SLIDE_DURATION_MS : RETURN_DURATION_MS, easing: PHOTO_SLIDE_EASING });
        };

        const onDown = (e) => {
            clearDrag();
            if (!e.isPrimary || e.button !== 0) return;
            const target = swipeTarget(e.target);
            if (!target) return;
            drag = { ...target, pointerId: e.pointerId, x: e.clientX, y: e.clientY, axis: null, offset: 0 };
            if (e.isTrusted && e.pointerType === 'mouse') target.image.setPointerCapture?.(e.pointerId);
        };

        const onMove = e => {
            if (!drag || drag.pointerId !== e.pointerId) return;
            const dx = e.clientX - drag.x;
            const dy = e.clientY - drag.y;
            if (!drag.axis && Math.hypot(dx, dy) >= PHOTO_TOUCH_SLOP) {
                drag.axis = Math.abs(dx) >= Math.abs(dy) * 1.25 ? 'horizontal' : 'vertical';
            }
            if (drag.axis !== 'horizontal' || reducedMotion?.matches) return;
            const resistance = previewButton(drag.root, dx < 0)?.disabled ? 0.2 : 0.65;
            drag.offset = Math.max(-DRAG_LIMIT, Math.min(DRAG_LIMIT, dx * resistance));
            // 넘김 미리보기는 부모를 움직여 확대·회전 좌표에 섞이지 않게 한다.
            drag.body.style.setProperty('translate', `${drag.offset}px 0px`);
        };

        const onUp = (e) => {
            if (!drag || drag.pointerId !== e.pointerId) return;
            const dx = e.clientX - drag.x;
            const advance = e.type === 'pointerup' && drag.axis !== 'vertical' && isFitted(drag.image)
                && Math.abs(dx) >= SWIPE_DISTANCE && isHorizontalPhotoSwipe(dx, e.clientY - drag.y);
            finishDrag(advance ? dx < 0 : undefined);
        };

        const onMouseDown = e => {
            if (e.button !== 0 || e.target !== drag?.image) return;
            e.preventDefault();
            e.stopPropagation();
        };

        const onTouch = e => {
            if (e.type === 'touchstart') {
                touchImage = e.touches.length === 1 ? swipeTarget(e.target)?.image : null;
                // 한 손가락 넘김이 핀치로 바뀌면 AntD가 두 손가락을 받는다.
                if (e.touches.length > 1) clearDrag();
            }
            if (e.target !== touchImage) return;
            e.stopPropagation();
            if (e.type === 'touchend' || e.type === 'touchcancel') touchImage = null;
        };

        const controller = new view.AbortController();
        const opts = { capture: true, signal: controller.signal };
        ownerDocument.addEventListener('pointerdown', onDown, opts);
        ownerDocument.addEventListener('pointermove', onMove, opts);
        ownerDocument.addEventListener('pointerup', onUp, opts);
        ownerDocument.addEventListener('pointercancel', onUp, opts);
        ownerDocument.addEventListener('lostpointercapture', onUp, opts);
        ownerDocument.addEventListener('mousedown', onMouseDown, opts);
        ownerDocument.addEventListener('wheel', e => {
            if (e.target.closest?.(PREVIEW_ROOT)) clearDrag();
        }, { ...opts, passive: true });
        ownerDocument.addEventListener('keydown', e => {
            if (['Escape', 'ArrowLeft', 'ArrowRight'].includes(e.key)) clearDrag();
        }, opts);
        for (const type of ['touchstart', 'touchmove', 'touchend', 'touchcancel']) {
            ownerDocument.addEventListener(type, onTouch, { ...opts, passive: true });
        }
        view.addEventListener('blur', clearDrag, { signal: controller.signal });
        return () => {
            controller.abort();
            clearDrag();
        };
    }, [ownerDocument]);
};

export default useImagePreviewSwipe;
