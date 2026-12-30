import type { Modifier } from '@dnd-kit/core';
import { getEventCoordinates } from '@dnd-kit/utilities';

type Box = { left: number; top: number; width: number; height: number };
type Point = { x: number; y: number };

function centre(box: Box) {
    return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
}

function distanceToEdge(point: Point, target: Box) {
    const middle = centre(target);
    return Math.hypot(point.x - middle.x, point.y - middle.y) - Math.min(target.width, target.height) / 2;
}

export function insideTrash(point: Point, target: Box) {
    return target.width > 0 && target.height > 0 && distanceToEdge(point, target) <= 0;
}

// 그리드의 자동 스크롤 구간에서 휴지통으로 향할 때만 멈추고 양쪽 가장자리는 정렬에 남겨요.
export function approachingTrash(point: Point | null, width: number, height: number) {
    return Boolean(point && Math.abs(point.x - width / 2) <= 78
        && point.y >= height - Math.max(152, height * 0.2));
}

// 흡착은 미리보기에만 적용해 손가락이 원 밖에 있으면 삭제되지 않게 한다.
export function attractPhoto(target: Box): Modifier {
    return ({ activatorEvent, active, transform }) => {
        const initial = active?.rect.current.initial;
        const touch = activatorEvent && getEventCoordinates(activatorEvent);
        if (!initial || !touch || !target.width || !target.height) return transform;
        const gap = distanceToEdge({ x: touch.x + transform.x, y: touch.y + transform.y }, target);
        const amount = Math.min(1, Math.max(0, 1 - gap / 48));
        if (!amount) return transform;
        const weight = amount * amount * (3 - 2 * amount);
        const origin = centre(initial);
        const end = centre(target);
        return {
            ...transform,
            x: transform.x + (end.x - origin.x - transform.x) * weight,
            y: transform.y + (end.y - origin.y - transform.y) * weight,
        };
    };
}
