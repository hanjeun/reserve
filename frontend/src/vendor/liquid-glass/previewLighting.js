const lightReach = 48;
const cardPixelBudget = 96_000;
const nearPointer = new WeakSet();

export function cursorLightWeight(dx, dy, halfWidth, halfHeight) {
    const distance = Math.max(0, Math.abs(dx) - halfWidth, Math.abs(dy) - halfHeight);
    return Math.max(0, 1 - distance / lightReach);
}

function reaches(rect, point) {
    const halfWidth = rect.width / 2;
    const halfHeight = rect.height / 2;
    const dx = point.x - rect.left - halfWidth;
    const dy = point.y - rect.top - halfHeight;
    return cursorLightWeight(dx, dy, halfWidth, halfHeight) > 0;
}

// 한 프레임의 좌표를 그리기 전에 모아 읽는다. 스크롤·팝업 이동 뒤에는 이전 좌표를 쓰지 않는다.
export function collectRelights(views, pointer, beam) {
    const pending = new Set();
    const readings = new Map();
    const held = beam.id !== -1;
    for (const { visible, canvas } of views) {
        if (!visible) continue;
        const host = canvas.parentElement;
        // 큰 카드는 고정된 반사의 밝기만 CSS로 바꾼다.
        if (!host || host.classList.contains('reserve-glass-beta-pane')) continue;
        let near = false;
        if (pointer.active || held) {
            // 공통 오버레이의 부모는 실제 버튼이 아니라 화면 전체다.
            if (canvas.classList.contains('reserve-liquid-glass')) near = true;
            else {
                if (!readings.has(host)) {
                    const rect = host.getBoundingClientRect();
                    readings.set(host, (pointer.active && reaches(rect, pointer)) || (held && reaches(rect, beam)));
                }
                near = readings.get(host);
            }
        }
        if (near) {
            nearPointer.add(canvas);
            pending.add(canvas);
        } else if (nearPointer.has(canvas)) {
            // 화면을 벗어날 때 엔진의 감쇠가 끝날 때까지, 다른 면으로 이동할 때 한 번 더 그린다.
            if (pointer.active || !pointer.mix) nearPointer.delete(canvas);
            pending.add(canvas);
        }
    }
    return pending;
}

export function glassPixelRatio(canvas, width, height) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (!canvas.parentElement?.classList.contains('reserve-glass-beta-pane')) return dpr;
    // 넓은 카드에서는 가장자리 무늬만 샘플링한다. 글자·아이콘·입력은 원래 해상도의 DOM이다.
    return Math.min(dpr, 1, Math.sqrt(cardPixelBudget / (width * height)));
}
