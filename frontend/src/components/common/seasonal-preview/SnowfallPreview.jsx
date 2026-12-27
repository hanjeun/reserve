import { useLayoutEffect, useRef } from 'react';
import PropTypes from 'prop-types';
import Snowflake from 'react-snowfall/lib/Snowflake.js';
import { snowfallBaseStyle, targetFrameTime } from 'react-snowfall/lib/config.js';
import { useWindowWidth } from '../../../hooks/useWindowWidth';

const snow = {
    color: '#98bce8', radius: [1.2, 3.6], opacity: [0.42, 0.86],
    speed: [0.48, 1.25], wind: [-0.45, 0.85],
};

// 라이브러리의 비공개 좌표를 수정하지 않고 drawCircle에서 같은 원을 양쪽 캔버스에 전달해요.
class FlakePath {
    constructor(flake, index) {
        this.flake = flake;
        this.index = index;
        flake.drawCircle(this);
    }

    moveTo() { /* 그릴 구간을 정한 뒤 시작점을 옮겨요. */ }

    arc(x, y, radius) {
        this.x = x;
        this.y = y;
        this.radius = radius;
    }

    draw(ctx, left, top) {
        ctx.moveTo(left, top);
        ctx.arc(left, top, this.radius, 0, Math.PI * 2);
    }
}

// 화면 가까이에 있는 구간만 한 시계로 갱신하고, 화면을 벗어난 캔버스는 즉시 해제해요.
function createSnowField() {
    const layers = new Map();
    let paths = [];
    let frame;
    let last;
    const paint = steps => {
        const first = Math.min(...layers.keys());
        const end = Math.max(...layers.keys());
        for (const { ctx, canvas } of layers.values()) {
            ctx.clearRect(0, 0, canvas.width, canvas.height);
            ctx.beginPath();
        }
        for (const path of paths) {
            const { width, height } = layers.get(path.index).canvas;
            const { flake, radius } = path;
            if (steps > 0) {
                // 눈송이의 원래 순환 거리는 높이 + 지름이에요. 중심이 정확히 한 구간을 이동하도록 맞춰요.
                flake.update(width, height - 2 * radius, steps);
                flake.drawCircle(path);
            }
            const top = (path.y + radius + height) % height;
            const left = path.x < -radius ? path.x + width + 2 * radius : path.x;
            if (top < path.top) path.index = layers.has(path.index + 1) ? path.index + 1 : first;
            path.top = top;
            path.draw(layers.get(path.index).ctx, left, top);
            if (top < radius) path.draw((layers.get(path.index - 1) ?? layers.get(end)).ctx, left, top + height);
            if (top + radius > height) path.draw((layers.get(path.index + 1) ?? layers.get(first)).ctx, left, top - height);
        }
        for (const { ctx } of layers.values()) ctx.fill();
    };
    const tick = now => {
        paint(Math.max(0, now - last) / targetFrameTime);
        last = now;
        frame = requestAnimationFrame(tick);
    };
    return (index, canvas, ctx, count) => {
        layers.set(index, { canvas, ctx });
        for (const flake of Snowflake.createSnowflakes(canvas, count, snow)) paths.push(new FlakePath(flake, index));
        paint(0);
        if (layers.size === 1) {
            last = performance.now();
            frame = requestAnimationFrame(tick);
        }
        return () => {
            layers.delete(index);
            paths = paths.filter(path => path.index !== index);
            if (!layers.size) cancelAnimationFrame(frame);
        };
    };
}

export default function SnowfallPreview({ index = 0, fieldRef }) {
    const ref = useRef(null);
    const localField = useRef(null);
    const count = useWindowWidth() < 576 ? 26 : 48;
    useLayoutEffect(() => {
        const canvas = ref.current;
        const ctx = canvas.getContext('2d');
        if (!ctx) return undefined;

        const field = fieldRef ?? localField;
        field.current ??= createSnowField();
        let release;
        const resize = () => {
            const { offsetWidth: width, offsetHeight: height } = canvas;
            if (release && canvas.width === width && canvas.height === height) return;
            release?.();
            release = undefined;
            canvas.width = width;
            canvas.height = height;
            if (!width || !height) return;
            ctx.fillStyle = snow.color;
            release = field.current(index, canvas, ctx, count);
        };
        resize();
        const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(resize) : null;
        if (observer) observer.observe(canvas);
        else window.addEventListener('resize', resize);
        return () => {
            release?.();
            observer?.disconnect();
            window.removeEventListener('resize', resize);
        };
    }, [count, fieldRef, index]);

    return <canvas ref={ref} style={snowfallBaseStyle} data-testid="SnowfallCanvas" />;
}

SnowfallPreview.propTypes = { index: PropTypes.number, fieldRef: PropTypes.object };
