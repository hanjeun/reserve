import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation } from 'react-router-dom';
import PropTypes from 'prop-types';
import { DESIGN_HEIGHT, getGlassEngine, rgbCss, SPRINGS, stepSpring } from '../../vendor/liquid-glass/v3.1/engine';
import { GlassLayer } from '../../vendor/liquid-glass/v3.1/glass-layer';

const FALLBACK_PREFS = '(prefers-reduced-transparency: reduce), (forced-colors: active)';
const ICON_CONTROLS = [
    '.reserve-icon-tool', '.reserve-header-search', '.reserve-header-back', '.reserve-header-workspace-menu',
    '.reserve-store-view-toggle', '.reserve-explore-region-trigger', '.reserve-favorite-button',
    '.reserve-chat-close', '.reserve-chat-tool', '.reserve-chat-icon-button', '.reserve-messenger-list-refresh',
    '.reserve-messenger-mobile-back', '.ant-modal-root .ant-modal-close', '.reserve-workspace-drawer .ant-drawer-close',
].join(', ');
const CONTROLS = [ICON_CONTROLS, '.reserve-filter-menu-surface', '.reserve-messenger-launcher'].join(', ');
const BLOCKED = [
    ':disabled', '[aria-disabled="true"]', '[aria-busy="true"]', '[inert]', '[hidden]', '[aria-hidden="true"]',
    '.reserve-text-link', '.reserve-btn--link',
    '[data-glass-host]',
].join(', ');
const iconOptics = { light: 0.68, reflection: 0.7, inner: 0.2, shadow: 0, outlineAlpha: 0 };
const PADDING = 8;
const gray = lightness => [lightness, lightness, lightness];

function controlFor(node) {
    const control = node instanceof Element ? node.closest(CONTROLS) : null;
    return control && !control.closest(BLOCKED) ? control : null;
}

function measureControl(control) {
    const rect = control.getBoundingClientRect();
    if (rect.width < 12 || rect.width > 760 || rect.height < 12 || rect.height > 160 || rect.bottom <= 0 || rect.top >= window.innerHeight) return null;
    const style = getComputedStyle(control);
    const iconScale = Number.parseFloat(style.getPropertyValue('--reserve-icon-current-scale'));
    const face = iconScale ? getComputedStyle(control, '::before') : style;
    const width = iconScale ? (Number.parseFloat(face.width) || rect.width) * iconScale : rect.width;
    const height = iconScale ? (Number.parseFloat(face.height) || rect.height) * iconScale : rect.height;
    const corner = face.borderTopLeftRadius;
    const shortSide = Math.min(width, height);
    const radius = Math.min(shortSide / 2, (Number.parseFloat(corner) || 0) * (corner.endsWith('%') ? shortSide / 100 : (iconScale || 1)));
    return { x: rect.x + (rect.width - width) / 2, y: rect.y + (rect.height - height) / 2, width, height, radius };
}

function bindGlass(canvas, engine, ctx, dark, selectIcon) {
    const base = gray(dark ? 0.16 : 0.97);
    const depth = gray(dark ? 0.11 : 0.88);
    const shine = rgbCss(gray(dark ? 0.5 : 1));
    const pressed = { x: 0, v: 0 };
    const glow = { x: 0, v: 0 };
    let hover = null, press, control, shape, frame, painted;
    let pressId;
    let visibleIcon = null;

    const update = () => {
        const active = press || hover;
        const nextIcon = active?.matches(ICON_CONTROLS) ? active : null;
        if (nextIcon !== visibleIcon) {
            visibleIcon = nextIcon;
            selectIcon(nextIcon);
        }
        if (nextIcon) {
            view.lost();
            return;
        }
        if (!active && !control) return;
        control = active || control;
        view.dirty = true;
        if (view.visible) engine.wake();
        else {
            // 표시할 버튼이 없는 동안에는 전역 포인터 이동이 엔진을 깨우지 않는다.
            view.visible = true;
            engine.add(view);
        }
    };

    const view = {
        canvas, ctx, dirty: true, visible: false,
        step: (seconds, reduced) => {
            const active = Boolean(press || hover);
            if (reduced || !control?.isConnected) {
                view.lost();
                return false;
            }
            const moving = stepSpring(pressed, press ? 1 : 0, SPRINGS.press, seconds);
            const lighting = stepSpring(glow, active ? 1 : 0, SPRINGS.hoverX, seconds);
            if (!active && !moving && !lighting) view.lost();
            return moving || lighting;
        },
        lens: () => {
            if (!view.visible || glow.x <= 0.001) return null;
            shape = control && measureControl(control);
            if (!shape) return null;
            const { x, y, width, height, radius } = shape;
            const w = width + PADDING * 2;
            const h = height + PADDING * 2;
            frame = { w, h };
            // 같은 텍스처와 조명을 재사용해 그리기를 건너뛰어도 투명도는 계속 움직인다.
            canvas.style.opacity = Math.min(0.68, glow.x * 0.5 + pressed.x * 0.18);
            return {
                left: x - PADDING, top: y - PADDING, width: w, height: h, unit: height / DESIGN_HEIGHT,
                cx: w / 2, cy: h / 2, hx: width / 2, hy: height / 2,
                radius, bodyX: 0, bevel: 44, band: 17, shadow: 0, shadowSoftness: 0, shadowOffset: 0,
                strength: 1, color: depth, surface: base, edgeClear: 0.5, borderAlpha: 0,
                screenX: x + width / 2, screenY: y + height / 2, cursorLight: true,
                tune: { caustic: 0, reflection: 1, fresnel: 1.15 },
                refraction: {
                    paint: back => {
                        // 테마는 바인딩 동안 고정되므로 크기와 해상도가 같으면 GPU의 반사 무늬를 재사용한다.
                        const { width: pixelsX, height: pixelsY } = back.canvas;
                        const dpr = window.devicePixelRatio;
                        if (painted?.w === w && painted.h === h && painted.pixelsX === pixelsX &&
                            painted.pixelsY === pixelsY && painted.dpr === dpr) return false;
                        const reflection = back.createLinearGradient(0, 0, w, h);
                        reflection.addColorStop(0, shine);
                        reflection.addColorStop(0.43, rgbCss(base));
                        reflection.addColorStop(1, rgbCss(depth));
                        back.fillStyle = reflection;
                        back.fillRect(0, 0, w, h);
                        painted = { w, h, pixelsX, pixelsY, dpr };
                        return true;
                    },
                    refract: 24 + pressed.x * 10, magnify: 0.12, dispersion: 0, blurCenter: 0, blurEdge: 0.17, frost: 0.23, blur: 1.8,
                },
            };
        },
        drawn: () => {
            if (!shape || !frame || !view.visible) return;
            // 글자 위에 레이어가 겹치지 않도록 표면 가장자리에만 빛을 남긴다.
            const { width, height, radius } = shape;
            const rim = Math.min(2, Math.min(width, height) / 8);
            const inset = PADDING + rim;
            ctx.save();
            ctx.setTransform(canvas.width / frame.w, 0, 0, canvas.height / frame.h, 0, 0);
            ctx.globalCompositeOperation = 'destination-in';
            ctx.beginPath();
            ctx.roundRect(PADDING, PADDING, width, height, radius);
            ctx.fill();
            ctx.globalCompositeOperation = 'destination-out';
            ctx.filter = 'blur(1.75px)';
            ctx.beginPath();
            ctx.roundRect(inset, inset, width - rim * 2, height - rim * 2, Math.max(0, radius - rim));
            ctx.fill();
            ctx.restore();
            if (canvas.dataset.glassReady === undefined) canvas.dataset.glassReady = '';
        },
        lost: () => {
            if (!view.visible) return;
            view.visible = false;
            engine.remove(view);
            delete canvas.dataset.glassReady;
            pressed.x = pressed.v = glow.x = glow.v = 0;
            control = null;
            shape = null;
            painted = null;
        },
    };

    const pointerPosition = node => {
        const next = controlFor(node);
        if (next !== hover) { hover = next; update(); }
    };
    const release = event => {
        if (!press || event.pointerId !== pressId) return;
        press = undefined;
        pressId = undefined;
        hover = event.type === 'pointerup' && event.pointerType === 'mouse' ? controlFor(event.target) : null;
        update();
    };
    const leaveWindow = () => {
        if (!hover && !press) return;
        hover = null;
        press = undefined;
        pressId = undefined;
        update();
    };
    const listeners = {
        pointerover: event => { if (event.pointerType === 'mouse') pointerPosition(event.target); },
        // 문서 안에서 이동할 때는 이어지는 pointerover에서 한 번만 대상을 찾는다.
        pointerout: event => { if (event.pointerType === 'mouse' && !event.relatedTarget) pointerPosition(null); },
        pointerdown: event => {
            if (!event.isPrimary || event.button !== 0) return;
            const target = controlFor(event.target);
            if (!target) return;
            press = target;
            pressId = event.pointerId;
            update();
        },
        pointerup: release,
        pointercancel: release,
        scroll: () => { if (control && !view.dirty) update(); },
    };
    window.addEventListener('blur', leaveWindow);
    Object.entries(listeners).forEach(([name, listen]) => document.addEventListener(name, listen, { capture: true, passive: true }));
    return () => {
        window.removeEventListener('blur', leaveWindow);
        Object.entries(listeners).forEach(([name, listen]) => document.removeEventListener(name, listen, true));
        view.lost();
        if (visibleIcon) selectIcon(null);
    };
}

export default function LiquidGlassSurface({ dark }) {
    const ref = useRef(null);
    const { pathname } = useLocation();
    const [face, setFace] = useState(null);
    useEffect(() => {
        const canvas = ref.current;
        const preferences = window.matchMedia(FALLBACK_PREFS);
        const connect = () => {
            if (preferences.matches) return undefined;
            try {
                const ctx = canvas.getContext('2d');
                const engine = ctx?.roundRect && getGlassEngine();
                return engine ? bindGlass(canvas, engine, ctx, dark, setFace) : undefined;
            } catch {
                return undefined;
            }
        };
        let disconnect = connect();
        const sync = () => { disconnect?.(); disconnect = connect(); };
        preferences.addEventListener('change', sync);
        return () => { preferences.removeEventListener('change', sync); disconnect?.(); };
    }, [dark, pathname]);

    return <>
        <canvas ref={ref} aria-hidden="true" className="reserve-liquid-glass" />
        {/* 같은 공식 레이어 하나를 실제 클릭 영역 안의 표시 면으로 옮긴다. */}
        {face && createPortal(<span className="reserve-glass-beta-icon-face" data-glass-host="" aria-hidden="true">
            <GlassLayer material="tinted" swell={false} pull={false} optics={iconOptics} />
        </span>, face)}
    </>;
}

LiquidGlassSurface.propTypes = { dark: PropTypes.bool.isRequired };
