import { useCallback, useContext, useEffect, useRef, useSyncExternalStore } from 'react';
import PropTypes from 'prop-types';
import { Modal } from 'antd';
import { fillRef } from '@rc-component/util';
import useReducedMotion from '../../hooks/useReducedMotion';
import GlassPreviewFace from './GlassPreviewFace';
import { breakpoints, mq } from '../../styles/tokens';
import { WorkspaceActivityContext } from '../layout/workspaceActivity';

const MOBILE_QUERY = mq.below(breakpoints.card);
const VIEWPORT_HEIGHT = '--reserve-modal-viewport-height';
const VIEWPORT_TOP = '--reserve-modal-viewport-top';
const mobileSnapshot = () => typeof window !== 'undefined'
    && typeof window.matchMedia === 'function' && window.matchMedia(MOBILE_QUERY).matches;
const subscribeMobile = callback => {
    if (typeof window.matchMedia !== 'function') return () => {};
    const media = window.matchMedia(MOBILE_QUERY);
    media.addEventListener('change', callback);
    return () => media.removeEventListener('change', callback);
};
const clearViewport = surface => {
    surface?.style.removeProperty(VIEWPORT_HEIGHT);
    surface?.style.removeProperty(VIEWPORT_TOP);
};

/**
 * 포털·포커스 제한·닫힘 수명은 AntD에 맡기고 모바일 표면만 조정한다.
 * @param {import('antd').ModalProps & {
 *   mobileSize?: 'content' | 'tall' | 'form', mobileSheet?: boolean, keepPageLayout?: boolean,
 *   panelRef?: import('react').Ref<HTMLDivElement>
 * }} props
 */
export default function ResponsiveModal({
    mobileSize = 'content', mobileSheet = true, keepPageLayout = false, open: requestedOpen, title, rootClassName,
    panelRef: forwardedPanelRef, afterOpenChange, transitionName = 'reserve-modal-fade', maskTransitionName,
    ...modalProps
}) {
    const workspaceActive = useContext(WorkspaceActivityContext);
    const open = requestedOpen && workspaceActive;
    const onCancel = modalProps.onCancel;
    useEffect(() => { if (!workspaceActive && requestedOpen) onCancel?.(); }, [workspaceActive, requestedOpen, onCancel]);
    const mobile = useSyncExternalStore(subscribeMobile, mobileSnapshot, () => false);
    const reducedMotion = useReducedMotion();
    const panelRef = useRef(null);
    const titleRef = useRef(null);
    const focusFrame = useRef(null);
    const initialFocusPending = useRef(false);
    const syncViewport = useRef(null);
    const openRef = useRef(open);
    const forwardedRef = useRef(forwardedPanelRef);

    const focusInitialContent = useCallback(() => {
        const panel = panelRef.current;
        if (!openRef.current || !panel || !initialFocusPending.current) return;
        initialFocusPending.current = false;
        const active = document.activeElement;
        // 진입 중 호출부나 사용자가 지정한 입력 포커스를 유지한다.
        if (panel.contains(active) && active !== panel && !active.matches('.ant-modal-close')) return;
        (titleRef.current ?? panel).focus({ preventScroll: true });
    }, []);

    const setPanelRef = useCallback(panel => {
        panelRef.current = panel;
        fillRef(forwardedRef.current, panel);
        if (focusFrame.current !== null) cancelAnimationFrame(focusFrame.current);
        if (panel) {
            initialFocusPending.current = true;
            // rc-dialog가 실행 도구를 기록한 뒤 초기 포커스를 옮긴다.
            focusFrame.current = requestAnimationFrame(focusInitialContent);
        }
    }, [focusInitialContent]);

    useEffect(() => {
        if (forwardedRef.current === forwardedPanelRef) return;
        fillRef(forwardedRef.current, null);
        forwardedRef.current = forwardedPanelRef;
        fillRef(forwardedPanelRef, panelRef.current);
    }, [forwardedPanelRef]);

    useEffect(() => {
        openRef.current = open;
        initialFocusPending.current = !!open;
        if (focusFrame.current !== null) cancelAnimationFrame(focusFrame.current);
        if (open) focusFrame.current = requestAnimationFrame(focusInitialContent);
    }, [open, focusInitialContent]);

    useEffect(() => () => {
        if (focusFrame.current !== null) cancelAnimationFrame(focusFrame.current);
    }, []);

    const sheet = mobile && mobileSheet;
    // iOS WebKit은 body를 fixed로 바꾸면 접힌 브라우저 바의 공간이 남을 수 있다.
    // 시트도 안내창과 같은 배경 터치 잠금과 스크롤 복원을 사용한다.
    const webKit = mobile && globalThis.CSS?.supports?.('-webkit-touch-callout', 'none');
    const preserveLayout = keepPageLayout || (sheet && webKit);
    useEffect(() => {
        if (!open || !mobile || !(mobileSheet || preserveLayout)) return undefined;
        const viewport = window.visualViewport;
        let frame, settleTimer;
        let surface;
        const sync = () => {
            frame = undefined;
            surface = panelRef.current?.closest('.ant-modal-root');
            if (!surface) return;
            if (viewport?.scale && Math.abs(viewport.scale - 1) > 0.01) return;
            if (!viewport || !(viewport.height > 0)) {
                clearViewport(surface);
                return;
            }
            // Safari 키보드 이동 중 폼 재렌더 없이 DOM 변수로 뷰포트를 맞춘다.
            const { style } = surface;
            const height = `${viewport.height}px`, top = `${viewport.offsetTop || 0}px`;
            if (style.getPropertyValue(VIEWPORT_HEIGHT) !== height) style.setProperty(VIEWPORT_HEIGHT, height);
            if (style.getPropertyValue(VIEWPORT_TOP) !== top) style.setProperty(VIEWPORT_TOP, top);
            if (!mobileSheet) return;
            const body = panelRef.current.querySelector('.ant-modal-body');
            const active = document.activeElement;
            if (!body?.contains(active) || !active.matches('input, textarea, [contenteditable="true"]')) return;
            const bounds = body.getBoundingClientRect();
            const field = active.getBoundingClientRect();
            if (field.bottom > bounds.bottom - 12) body.scrollTop += field.bottom - bounds.bottom + 12;
            else if (field.top < bounds.top + 12) body.scrollTop += field.top - bounds.top - 12;
        };
        const schedule = () => {
            if (frame == null) frame = requestAnimationFrame(sync);
        };
        // 사진 선택기 복귀 직후에는 바 전환이 끝나도 최종 resize가 생략될 수 있다.
        const settle = () => {
            schedule();
            clearTimeout(settleTimer);
            settleTimer = window.setTimeout(schedule, 300);
        };
        const fileReturn = event => {
            if (event.target?.matches?.('input[type="file"]')) settle();
        };
        syncViewport.current = schedule;
        viewport?.addEventListener('resize', schedule);
        viewport?.addEventListener('scroll', schedule);
        viewport?.addEventListener('scrollend', schedule);
        window.addEventListener('resize', schedule);
        window.addEventListener('pageshow', settle);
        window.addEventListener('focus', settle);
        document.addEventListener('visibilitychange', settle);
        document.addEventListener('change', fileReturn, true);
        document.addEventListener('cancel', fileReturn, true);
        document.addEventListener('focusin', schedule);
        document.addEventListener('focusout', settle);
        schedule();
        return () => {
            cancelAnimationFrame(frame);
            clearTimeout(settleTimer);
            viewport?.removeEventListener('resize', schedule);
            viewport?.removeEventListener('scroll', schedule);
            viewport?.removeEventListener('scrollend', schedule);
            window.removeEventListener('resize', schedule);
            window.removeEventListener('pageshow', settle);
            window.removeEventListener('focus', settle);
            document.removeEventListener('visibilitychange', settle);
            document.removeEventListener('change', fileReturn, true);
            document.removeEventListener('cancel', fileReturn, true);
            document.removeEventListener('focusin', schedule);
            document.removeEventListener('focusout', settle);
            if (!preserveLayout) clearViewport(surface);
            syncViewport.current = null;
        };
    }, [open, mobile, mobileSheet, preserveLayout]);

    const classes = [rootClassName, 'reserve-responsive-modal-root', mobileSheet && 'reserve-modal-sheet-root',
        mobileSheet && `reserve-modal-sheet-${mobileSize}`, preserveLayout && 'reserve-modal-keep-page-layout'].filter(Boolean).join(' ');

    return (
        <Modal
            {...modalProps}
            scrollLock={webKit && preserveLayout ? false : modalProps.scrollLock}
            open={open}
            rootClassName={classes}
            panelRef={setPanelRef}
            title={title ? <div ref={titleRef} tabIndex={-1} className="reserve-responsive-modal-title">{title}</div> : title}
            transitionName={sheet ? (reducedMotion ? '' : 'reserve-modal-sheet-motion') : transitionName}
            maskTransitionName={sheet && reducedMotion ? '' : maskTransitionName}
            afterOpenChange={visible => {
                if (visible) {
                    focusInitialContent();
                    syncViewport.current?.();
                } else if (preserveLayout) clearViewport(panelRef.current?.closest('.ant-modal-root'));
                afterOpenChange?.(visible);
            }}
        >
            {import.meta.env.VITE_RESERVE_GLASS_PREVIEW
                ? <>{modalProps.children}<GlassPreviewFace dialog /></>
                : modalProps.children}
        </Modal>
    );
}

ResponsiveModal.propTypes = {
    scrollLock: PropTypes.bool,
    mobileSize: PropTypes.oneOf(['content', 'tall', 'form']),
    mobileSheet: PropTypes.bool,
    keepPageLayout: PropTypes.bool,
    open: PropTypes.bool,
    title: PropTypes.node,
    rootClassName: PropTypes.string,
    panelRef: PropTypes.oneOfType([PropTypes.func, PropTypes.shape({ current: PropTypes.any })]),
    afterOpenChange: PropTypes.func,
    transitionName: PropTypes.string,
    maskTransitionName: PropTypes.string,
};
