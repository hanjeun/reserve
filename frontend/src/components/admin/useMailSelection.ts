import { useLayoutEffect, useRef } from 'react';

export default function useMailSelection(ready: boolean, received: boolean, mailId: number) {
    const selected = useRef<HTMLElement>(null);
    useLayoutEffect(() => {
        const entry = selected.current;
        if (!ready || !entry) return;
        const thread = entry.closest<HTMLElement>('.reserve-mail-thread');
        const heading = entry.querySelector<HTMLElement>('.reserve-mail-direction');
        if (!thread || !heading) return;
        const panel = thread.closest<HTMLElement>('.reserve-mail-detail-scroll');
        if (!entry.previousElementSibling?.matches('article')) {
            if (panel) panel.scrollTop = 0;
            return;
        }

        // 이전 메일의 이미지와 HTML이 늦게 펼쳐져도 사용자가 읽기 시작하기 전까지만 위치를 보정해요.
        const events = new AbortController();
        const align = () => {
            if (events.signal.aborted || !entry.isConnected) return;
            if (panel) {
                panel.scrollTop = heading.getBoundingClientRect().top - thread.getBoundingClientRect().top;
            } else {
                heading.scrollIntoView?.({ block: 'start', behavior: 'instant' });
            }
        };
        const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(align);
        observer?.observe(thread);
        observer?.observe(entry);
        const stop = () => {
            events.abort();
            observer?.disconnect();
        };
        for (const type of ['wheel', 'touchstart', 'pointerdown', 'keydown']) {
            window.addEventListener(type, stop, { capture: true, passive: true, signal: events.signal });
        }
        if (panel) align();
        else requestAnimationFrame(align);
        return stop;
    }, [ready, received, mailId]);
    return selected;
}
