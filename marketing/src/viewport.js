import { bindStableViewportHeight } from '../../frontend/src/utils/stableViewportHeight.js';

const HEIGHT = '--marketing-preview-viewport-height';
const LAYOUT = '--marketing-layout-height';
const PHONE_WIDTH = '--marketing-preview-phone-width';
const TOOLBAR_TOP = '--marketing-toolbar-top';
const TOOLBAR_BOTTOM = '--marketing-toolbar-bottom';
const VISIBLE_HEIGHT = '--marketing-visible-height';
const EDITING = 'data-marketing-preview-editing';
export const MARKETING_PREVIEW_EDITS = 'reserve:marketing-preview-editing';

const zoomed = viewport => viewport && Math.abs(viewport.scale - 1) > 0.01;
const visibleHeight = view => !zoomed(view.visualViewport) && view.visualViewport?.height > 0
    ? view.visualViewport.height : view.innerHeight;
const keyboardResized = (before, now) => before - now > Math.max(96, before * 0.17);

export const isMarketingPreviewEditing = document => document.documentElement.hasAttribute(EDITING);
export const marketingLayoutHeight = document => document.documentElement.style.getPropertyValue(LAYOUT);

export function marketingViewportHeight(document) {
    return Number.parseFloat(document.documentElement.style.getPropertyValue(HEIGHT)) || visibleHeight(document.defaultView);
}

export function marketingSceneBounds(document) {
    const rect = document.querySelector('.marketing-header')?.getBoundingClientRect();
    const top = Math.max(0, rect?.top ?? 0);
    const header = top + (rect?.height ?? 64);
    const bottom = top + marketingViewportHeight(document);
    return { header, bottom, available: Math.max(1, bottom - header) };
}

export function installMarketingViewport(document) {
    const view = document.defaultView, root = document.documentElement, viewport = view.visualViewport;
    const releaseLayout = bindStableViewportHeight(root, LAYOUT, 'svh');
    const coarse = view.matchMedia('(pointer: coarse)');
    const reduced = view.matchMedia('(prefers-reduced-motion: reduce)');
    const footer = document.querySelector('footer');
    const layoutHeight = () => root.clientHeight || view.innerHeight;
    let lastWidth = view.innerWidth, lastHeight = layoutHeight();
    let lastVisible;
    let insetTop = 0, insetBottom = 0;
    let stableHeight = visibleHeight(view);
    let editing, frame, blurTimer;

    const scrollRange = (scene, height, offset = insetTop) => {
        const bounds = scene.getBoundingClientRect();
        const header = document.querySelector('.marketing-header')?.getBoundingClientRect().height ?? 64;
        const top = Math.max(0, view.scrollY + bounds.top - header - offset);
        const bottom = Math.max(top, view.scrollY + bounds.bottom - height - offset);
        return { top, bottom };
    };
    const scrollTo = top => {
        if (Math.abs(view.scrollY - top) > 1) view.scrollTo({ top, behavior: 'instant' });
    };
    // 앞 장면들도 함께 커지므로 스냅된 장면의 실제 경계만 따라간다.
    const snappedScene = height => {
        if (lastVisible == null || view.innerWidth !== lastWidth || (view.innerWidth > 768 && !coarse.matches)
            || reduced.matches || editing || root.classList.contains('marketing-scrolling')
            || keyboardResized(lastVisible, height) || keyboardResized(height, lastVisible)) return;
        const { header } = marketingSceneBounds(document);
        return [...document.querySelectorAll('.marketing-scene')].find(scene => {
            const bounds = scene.getBoundingClientRect();
            return bounds.bottom > header && Math.abs(bounds.top - header) <= 2;
        });
    };
    const updateBars = height => {
        const layout = layoutHeight();
        // 레이아웃 높이가 그대로인 브라우저에서만 가려진 영역을 추가로 확보해요.
        const covered = keyboardResized(layout, height) ? 0 : Math.max(0, Math.round(layout - height));
        const top = Math.min(covered, Math.max(0, Math.round(viewport?.offsetTop ?? 0)));
        const bottom = covered - top;
        if (height === lastVisible && layout === lastHeight && view.innerWidth === lastWidth
            && top === insetTop && bottom === insetBottom) return;
        const atEnd = footer && view.innerWidth === lastWidth && height < stableHeight
            && !keyboardResized(stableHeight, height) && Math.abs(root.scrollHeight - lastHeight - view.scrollY) <= 1;
        const anchor = !atEnd && snappedScene(height);
        lastVisible = height;
        // 바가 접히면 가용 화면이 100svh보다 커져요. 장면과 시연을 같은 높이로 맞춰요.
        const baseline = Number.parseFloat(marketingLayoutHeight(document));
        if (covered || Math.abs(baseline - height) > 0.5) root.style.setProperty(VISIBLE_HEIGHT, `${height}px`);
        else root.style.removeProperty(VISIBLE_HEIGHT);
        if (top !== insetTop) root.style.setProperty(TOOLBAR_TOP, `${top}px`);
        if (bottom !== insetBottom) footer?.style.setProperty(TOOLBAR_BOTTOM, `${bottom}px`);
        insetTop = top;
        insetBottom = bottom;
        lastWidth = view.innerWidth;
        lastHeight = layout;
        // 맨 끝에서 바가 펼쳐졌을 때만 푸터 끝을 따라가고, 읽던 중간 위치는 그대로 둬요.
        if (atEnd) scrollTo(root.scrollHeight - layout);
        else if (anchor) {
            const delta = anchor.getBoundingClientRect().top - marketingSceneBounds(document).header;
            if (Math.abs(delta) > 2) scrollTo(Math.max(0, view.scrollY + delta));
        }
    };
    const changed = () => document.dispatchEvent(new view.Event(MARKETING_PREVIEW_EDITS));
    const finish = (restore = false) => {
        if (!editing) return;
        const previous = editing;
        editing = undefined;
        view.clearTimeout(blurTimer);
        root.removeAttribute(EDITING);
        root.style.removeProperty(HEIGHT);
        previous.phone?.style.removeProperty(PHONE_WIDTH);
        if (!zoomed(viewport)) {
            const height = visibleHeight(view);
            if (restore || !keyboardResized(previous.height, height)) {
                updateBars(height);
                stableHeight = height;
            }
        }
        if (restore) {
            const { top, bottom } = scrollRange(previous.scene, stableHeight);
            scrollTo(Math.min(bottom, top + previous.offset));
        }
        changed();
    };
    const update = () => {
        frame = undefined;
        if (editing && view.innerWidth !== editing.width) finish();
        if (zoomed(viewport)) return;
        const height = visibleHeight(view);
        if (!editing) {
            // 포커스 알림보다 먼저 도착한 키보드 리사이즈는 기존 높이를 덮지 않는다.
            if (!document.activeElement?.matches('iframe[data-service-preview]') || !keyboardResized(stableHeight, height)) {
                updateBars(height);
                stableHeight = height;
            }
            return;
        }
        if (keyboardResized(editing.height, height)) {
            editing.keyboardShown = true;
            const { top, bottom } = scrollRange(editing.scene, height, viewport?.offsetTop ?? 0);
            scrollTo(Math.max(top, Math.min(bottom, view.scrollY)));
        } else if (editing.keyboardShown || !editing.focused) {
            finish(editing.keyboardShown);
        }
    };
    const schedule = () => { if (frame == null) frame = view.requestAnimationFrame(update); };
    const scroll = () => { if (editing) schedule(); };
    const reset = () => finish();
    if (!zoomed(viewport)) updateBars(stableHeight);
    view.addEventListener('resize', schedule);
    view.addEventListener('scroll', scroll, { passive: true });
    viewport?.addEventListener('resize', schedule);
    viewport?.addEventListener('scroll', schedule);
    view.addEventListener('pagehide', reset);

    return {
        setEditing(iframe, focused) {
            if (!focused) {
                if (editing?.iframe !== iframe) return;
                editing.focused = false;
                view.clearTimeout(blurTimer);
                // 포커스 해제 후 키보드가 내려가는 동안 같은 장면 높이를 유지한다.
                blurTimer = view.setTimeout(() => finish(), 700);
                schedule();
                return;
            }
            if (view.innerWidth > 768 && !coarse.matches) return;
            if (editing?.iframe === iframe) {
                editing.focused = true;
                view.clearTimeout(blurTimer);
                return;
            }
            const height = editing?.height ?? stableHeight;
            finish();
            const scene = iframe.closest('.marketing-scene');
            const phone = iframe.closest('.marketing-phone');
            if (!scene) return;
            const { top, bottom } = scrollRange(scene, height);
            editing = { iframe, scene, phone, height, width: view.innerWidth, focused: true, keyboardShown: false,
                offset: Math.max(0, Math.min(bottom, view.scrollY) - top) };
            if (phone?.offsetWidth) phone.style.setProperty(PHONE_WIDTH, `${phone.offsetWidth}px`);
            root.style.setProperty(HEIGHT, `${height}px`);
            root.setAttribute(EDITING, '');
            changed();
            schedule();
        },
        leaveEditing: reset,
        dispose() {
            reset();
            releaseLayout();
            root.style.removeProperty(TOOLBAR_TOP);
            root.style.removeProperty(VISIBLE_HEIGHT);
            footer?.style.removeProperty(TOOLBAR_BOTTOM);
            if (frame != null) view.cancelAnimationFrame(frame);
            view.removeEventListener('resize', schedule);
            view.removeEventListener('scroll', scroll);
            viewport?.removeEventListener('resize', schedule);
            viewport?.removeEventListener('scroll', schedule);
            view.removeEventListener('pagehide', reset);
        },
    };
}
