import { useCallback, useLayoutEffect, useRef } from 'react';
import PropTypes from 'prop-types';
import useReducedMotion from '../../hooks/useReducedMotion';
import { transitions } from '../../styles/tokens';

const hasMotionValue = value => value != null && value !== ''
    && (typeof value !== 'number' || Number.isFinite(value));
const rollingDuration = 560;
const springTiming = 'linear(0, .076 5%, .228 10%, .391 15%, .538 20%, .752 30%, .875 40%, .94 50%, .972 60%, .992 75%, 1)';
const rollingEasing = globalThis.CSS?.supports?.('animation-timing-function', springTiming)
    ? springTiming : 'cubic-bezier(.22,.75,.28,1)';
const translate = row => ({ transform: `translateY(${-row * 100}%)` });
const modulo = (value, length) => ((value % length) + length) % length;

function currentRow(motion) {
    if (!motion) return 0;
    const { animation, from, to } = motion;
    const progress = animation.effect?.getComputedTiming().progress ?? Number(animation.playState === 'finished');
    return from + (to - from) * progress;
}

function textRows(before, next, direction, motion, position) {
    const first = Math.floor(position);
    const rows = motion ? motion.rows.slice(first, Math.ceil(position) + 1) : [before];
    const from = position - first;
    const existing = rows.indexOf(next);
    if (existing !== -1) return { rows, from, to: existing };
    if (direction > 0) return { rows: [...rows, next], from, to: rows.length };
    return { rows: [next, ...rows], from: from + 1, to: 0 };
}

function digitRows(before, next, direction, trend, length, motion, position) {
    if (!length || !/^[0-9]$/.test(before) || !/^[0-9]$/.test(next)) return null;
    const orientation = trend * direction;
    const continuing = motion?.length === length && motion.orientation === orientation;
    const from = continuing ? motion.offset + position : Number(before) * orientation;
    const anchor = direction > 0 ? Math.ceil(from) : Math.floor(from);
    const to = anchor + direction * modulo((Number(next) * orientation - anchor) * direction, length);
    const offset = Math.floor(Math.min(from, to));
    const count = Math.ceil(Math.max(from, to)) - offset + 1;
    return {
        rows: Array.from({ length: count }, (_, index) => String(modulo((offset + index) * orientation, length))),
        from: from - offset, to: to - offset, offset, orientation, length,
    };
}

/**
 * 표시값만 전환하고 폼 상태와 접근성 이름은 즉시 갱신한다.
 * @param {{value?: string | number, children: string | number, modalOpen?: boolean, motionKey?: number,
 *   order?: number, direction?: 'up' | 'down', digitCount?: number, digitTrend?: 'up' | 'down',
 *   onMotionChange?: (moving: boolean) => void }} props
 */
const RollingFieldValue = ({ value, children, modalOpen = false, motionKey, order, direction: forcedDirection,
    digitCount, digitTrend, onMotionChange }) => {
    const surfaceRef = useRef(null);
    const previousRef = useRef(null);
    const snapshotRef = useRef({ value, text: children, modalOpen, motionKey, order });
    const motionRef = useRef(null);
    const motionChangeRef = useRef(onMotionChange);
    const reducedMotion = useReducedMotion();

    const stopMotion = useCallback(() => {
        const motion = motionRef.current;
        motionRef.current = null;
        if (motion) {
            motion.animation.onfinish = null;
            motion.animation.cancel();
        }
        const previous = previousRef.current;
        if (previous) previous.textContent = '';
        const surface = surfaceRef.current;
        if (surface) delete surface.dataset.rolling;
        motionChangeRef.current?.(false);
    }, []);
    useLayoutEffect(() => stopMotion, [stopMotion]);

    useLayoutEffect(() => {
        const before = snapshotRef.current;
        snapshotRef.current = { value, text: children, modalOpen, motionKey, order };
        motionChangeRef.current = onMotionChange;
        const previous = previousRef.current;
        // 첫 선택은 자리표시자를 즉시 대체하고 기존 값만 전환한다.
        if (reducedMotion || typeof previous.animate !== 'function'
            || !hasMotionValue(value) || !hasMotionValue(before.value)) {
            stopMotion();
            return;
        }
        if (value === before.value) {
            if (modalOpen !== before.modalOpen || children !== before.text) stopMotion();
            return;
        }
        // 직접 입력은 값 전환을 중단하고 커서 위치를 즉시 유지한다.
        if (motionKey !== undefined && motionKey === before.motionKey) {
            stopMotion();
            return;
        }
        const numeric = Number.isFinite(value) && Number.isFinite(before.value);
        const ordered = Number.isFinite(order) && Number.isFinite(before.order) && order !== before.order;
        // 메뉴에서 위 항목은 위로, 아래 항목은 아래로 들어온다. 숫자·날짜의 기존 방향은 유지한다.
        let direction = forcedDirection === 'down' ? -1 : forcedDirection === 'up' ? 1 : numeric ? Math.sign(value - before.value) : 1;
        if (!forcedDirection && ordered) direction = Math.sign(before.order - order);
        const trend = digitTrend === 'down' ? -1 : digitTrend === 'up' ? 1 : direction;
        const active = motionRef.current;
        const position = currentRow(active);
        const beforeText = String(before.text);
        const nextText = String(children);
        // 연속 변경은 이미 보이는 줄과 위치에서 이어진다.
        const roll = digitRows(beforeText, nextText, direction, trend, digitCount, active, position)
            ?? textRows(beforeText, nextText, direction, active, position);
        stopMotion();
        if (roll.from === roll.to) return;

        previous.replaceChildren(...roll.rows.map(label => {
            const row = document.createElement('span');
            row.textContent = label;
            return row;
        }));
        surfaceRef.current.dataset.rolling = 'true';
        const delay = before.modalOpen && !modalOpen ? Number.parseFloat(transitions.fast) * 1000 : 0;
        const animation = previous.animate([translate(roll.from), translate(roll.to)], {
            duration: rollingDuration, easing: rollingEasing, delay, fill: 'both',
        });
        motionRef.current = { ...roll, animation };
        animation.onfinish = () => {
            if (motionRef.current?.animation === animation) stopMotion();
        };
        motionChangeRef.current?.(true);
    }, [value, children, reducedMotion, modalOpen, motionKey, order, onMotionChange, forcedDirection, digitCount, digitTrend, stopMotion]);

    return (
        <span ref={surfaceRef} className="reserve-rolling-field-value" style={styles.surface}>
            <span style={styles.layer}>{children}</span>
            <span ref={previousRef} aria-hidden="true" style={styles.previous} />
        </span>
    );
};

const layer = { gridArea: '1 / 1' };
const styles = {
    surface: { position: 'relative', display: 'inline-grid', contain: 'layout paint', overflow: 'hidden', maxWidth: '100%', verticalAlign: 'bottom', fontVariantNumeric: 'tabular-nums' },
    layer,
    previous: { ...layer, position: 'absolute', inset: 0, whiteSpace: 'nowrap', pointerEvents: 'none' },
};

RollingFieldValue.propTypes = {
    value: PropTypes.oneOfType([PropTypes.number, PropTypes.string]),
    children: PropTypes.oneOfType([PropTypes.string, PropTypes.number]).isRequired,
    modalOpen: PropTypes.bool,
    motionKey: PropTypes.number,
    order: PropTypes.number,
    direction: PropTypes.oneOf(['up', 'down']),
    digitCount: PropTypes.number,
    digitTrend: PropTypes.oneOf(['up', 'down']),
    onMotionChange: PropTypes.func,
};

export default RollingFieldValue;
