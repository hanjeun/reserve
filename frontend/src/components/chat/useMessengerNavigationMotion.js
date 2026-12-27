import { useLayoutEffect, useRef } from 'react';
import { flushSync } from 'react-dom';

// 달력은 제목 영역 밖에 있지만 화면과 함께 움직여요. 고정 닫기 버튼은 그대로 둬요.
const panelSelector = ':scope > section, :scope > .reserve-messenger-list, :scope > .reserve-messenger-thread, :scope > .reserve-messenger-notification-shortcut';
const reduced = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** 전환 중에는 떠나는 실제 화면을 유지해 포커스·초안·API 구독을 복제하지 않는다. */
export default function useMessengerNavigationMotion(root, identity, screenKey) {
    const motion = useRef(null);

    const stop = () => {
        const current = motion.current;
        if (!current) return;
        motion.current = null;
        clearTimeout(current.timer);
        current.animations.forEach(animation => animation.cancel());
        current.locked.forEach(panel => panel.removeAttribute('inert'));
    };
    useLayoutEffect(() => stop, [identity, screenKey]);

    const animate = (direction, leaving, done) => {
        const panels = Array.from(root.current?.querySelectorAll(panelSelector) ?? [])
            .filter(panel => panel.getClientRects().length > 0);
        if (!panels.length || !panels[0].animate || reduced()) return false;
        const offset = (direction === 'back' ? -1 : 1) * (leaving ? -12 : 22);
        const edge = { opacity: leaving ? 0 : 0.36, transform: `translateX(${offset}px)` };
        const center = { opacity: 1, transform: 'translateX(0px)' };
        const duration = leaving ? 110 : 180;
        const locked = leaving ? panels.filter(panel => !panel.hasAttribute('inert')) : [];
        locked.forEach(panel => panel.setAttribute('inert', ''));
        const current = { leaving, locked, animations: panels.map(panel => panel.animate(leaving ? [center, edge] : [edge, center],
            { duration, easing: 'cubic-bezier(.22,.7,.25,1)', fill: 'both' })), timer: null };
        motion.current = current;
        const finish = () => {
            if (motion.current !== current) return;
            stop();
            done?.();
        };
        current.timer = window.setTimeout(finish, duration + 60);
        Promise.all(current.animations.map(animation => animation.finished)).then(finish, finish);
        return true;
    };

    const navigate = (direction, change, animateEntry = true) => {
        if (motion.current?.leaving) return;
        stop();
        const leaving = animate(direction, true, () => {
            flushSync(change);
            if (animateEntry) animate(direction, false);
        });
        if (!leaving) change();
    };
    const enter = direction => { stop(); animate(direction, false); };
    return { navigate, enter };
}
