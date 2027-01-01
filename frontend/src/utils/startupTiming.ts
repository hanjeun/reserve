type Step = 'entry' | 'session.start' | 'session.end' | 'route.commit';

// 같은 문서에서 첫 진입만 기록해요. URL·검색 조건·계정 정보는 넣지 않아요.
export function markStartup(step: Step) {
    const name = 'reserve.' + step;
    try {
        const clock = globalThis.performance;
        if (clock?.getEntriesByName?.(name, 'mark').length === 0) clock.mark?.(name);
    } catch {
        // 성능 측정이 제한된 브라우저에서도 인증과 화면 진입은 계속해요.
    }
}
