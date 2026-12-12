import { useLayoutEffect, useRef } from 'react';

const glassMotionAllowed = '(prefers-reduced-motion: no-preference) and (prefers-reduced-transparency: no-preference) and (forced-colors: none)';

const lensFrame = button => ({
    transform: `translate(${button.offsetLeft}px, ${button.offsetTop}px)`,
    width: `${button.offsetWidth}px`,
    height: `${button.offsetHeight}px`,
});

export default function useSegmentedLens(value) {
    const groupRef = useRef(null);
    const lensRef = useRef(null);
    const previousButton = useRef(null);
    const activeLens = useRef(null);

    useLayoutEffect(() => {
        const group = groupRef.current;
        const lens = lensRef.current;
        const selected = group?.querySelector('.reserve-segmented-btn--active');
        const previous = previousButton.current;
        previousButton.current = selected;
        if (!lens || !selected || previous === selected || !previous?.isConnected
            || document.documentElement.dataset.surface !== 'glass' || !window.matchMedia?.(glassMotionAllowed).matches
            || typeof lens.animate !== 'function' || !selected.offsetWidth) return;

        // 연속 선택은 이동 중인 면에서 이어가고, 여러 줄은 각 버튼의 실제 행 높이도 따른다.
        const current = activeLens.current && getComputedStyle(lens);
        const from = current ? { transform: current.transform, width: current.width, height: current.height } : lensFrame(previous);
        const to = lensFrame(selected);
        activeLens.current?.cancel();
        group.dataset.glassMoving = '';
        const animation = lens.animate([from, to], {
            duration: 300, easing: 'cubic-bezier(.23,.85,.32,1)', fill: 'both',
        });
        activeLens.current = animation;
        animation.onfinish = () => {
            if (activeLens.current !== animation) return;
            activeLens.current = null;
            delete group.dataset.glassMoving;
            animation.cancel();
        };
    }, [value]);
    useLayoutEffect(() => {
        const group = groupRef.current;
        return () => {
            if (!activeLens.current) return;
            activeLens.current.cancel();
            activeLens.current = null;
            delete group.dataset.glassMoving;
        };
    }, []);
    return { groupRef, lensRef };
}
