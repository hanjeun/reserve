// 브라우저 바의 작은 높이 변화가 정렬 기준이나 입자 좌표를 바꾸지 않게 해요.
export function bindStableViewportHeight(element, property, unit) {
    const document = element.ownerDocument;
    const view = document.defaultView;
    let width, height;

    const measure = () => {
        if (view.innerWidth === width && Math.abs(view.innerHeight - height) <= Math.min(96, height * 0.15)) return;
        width = view.innerWidth;
        height = view.innerHeight;
        const probe = document.createElement('div');
        probe.style.cssText = `position:fixed;visibility:hidden;pointer-events:none;width:0;height:100${unit}`;
        document.body.append(probe);
        const pixels = probe.offsetHeight || height;
        probe.remove();
        element.style.setProperty(property, `${pixels}px`);
    };
    measure();
    view.addEventListener('resize', measure);
    return () => {
        view.removeEventListener('resize', measure);
        element.style.removeProperty(property);
    };
}
