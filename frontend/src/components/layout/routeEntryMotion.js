export const getRouteHistoryIndex = () => {
    const index = window.history.state?.idx;
    return typeof index === 'number' ? index : null;
};

export const isSearchPath = pathname => /^\/search\/?$/.test(pathname);
const isGuidePath = pathname => /^\/guide\/(user|business|common)\/?$/.test(pathname);
export const clearRouteEntryMotion = content => {
    content?.classList.remove('reserve-route-entry--from-right', 'reserve-route-entry--from-left');
    content?.removeAttribute('data-account-entry');
    content?.removeAttribute('data-messages-entry');
};

// 같은 화면에서 탭·필터 주소를 보정해도 진입 경로를 기억하고, 뒤로 갈 때는 떠나는 기록을 봐요.
export function trackAccountEntry(entries, { previousHistoryIndex, historyIndex, navigationType, pathnameChanged, fromAccount }) {
    if (historyIndex == null) return fromAccount;
    if (fromAccount) entries.add(historyIndex);
    else if (navigationType === 'PUSH' || (navigationType === 'REPLACE' && pathnameChanged)) entries.delete(historyIndex);
    const back = navigationType === 'POP' && previousHistoryIndex != null && historyIndex < previousHistoryIndex;
    return entries.has(back ? previousHistoryIndex : historyIndex);
}

// 같은 화면의 view 정규화·필터 변경은 새 진입이 아니며, 진행 중인 진입을 취소하지도 않는다.
export const applyRouteEntryMotion = (content, {
    pathnameChanged, direction, skeletonShown, documentEntry = false,
    accountEntry = false, messagesEntry = false, reducedMotion = false,
}) => {
    if (!content) return;
    // 자식 골격의 커밋이 부모의 구독 갱신보다 먼저 끝날 수 있어요.
    if (skeletonShown) content.setAttribute('data-skeleton-shown', 'true');
    else content.removeAttribute('data-skeleton-shown');
    // 고정된 부모가 골격부터 본문까지 한 번 진입하며 중간 교체로 취소하거나 재시작하지 않아요.
    if (!pathnameChanged && !documentEntry && !reducedMotion) return;
    clearRouteEntryMotion(content);
    // 모션 줄이기를 해제해도 이미 열린 화면은 다시 움직이지 않아요.
    if (reducedMotion || documentEntry) return;
    if (messagesEntry) {
        content.setAttribute('data-messages-entry', '');
    } else if (direction) {
        content.getBoundingClientRect();
        if (accountEntry) content.setAttribute('data-account-entry', '');
        content.classList.add('reserve-route-entry--' + direction);
    }
};

// 자체 열림·닫힘 모션이 있는 경로는 페이지 이동 모션을 중복하지 않는다.
const hasOwnMotion = pathname => isSearchPath(pathname) || /^\/messages(\/|$)/.test(pathname);

// 두 위치가 모두 있고 서로 다르면 앞/뒤 방향을, 아니면 null 을 돌려준다.
const directionBetween = (previous, current, isKnown) => {
    if (!isKnown(previous) || !isKnown(current) || previous === current) return null;
    return current > previous ? 'from-right' : 'from-left';
};
const isTabIndex = (index) => index >= 0;
const isHistoryIndex = (index) => index != null;

export const resolveRouteEntryMotion = ({
    previousPathname,
    pathname,
    previousDiscoveryTabIndex,
    currentDiscoveryTabIndex,
    previousHistoryIndex,
    historyIndex,
    navigationType,
    explicitDirection,
}) => {
    if (!previousPathname || previousPathname === pathname || hasOwnMotion(pathname)) return null;
    // 대화 제목으로 연 상세 화면은 메신저가 닫힌 다음에 진입해요.
    if (hasOwnMotion(previousPathname)) {
        return /^\/messages\/?$/.test(previousPathname) && navigationType === 'PUSH'
            && explicitDirection === 'from-right' && /^\/(store|profile)\//.test(pathname) ? explicitDirection : null;
    }
    if (isGuidePath(previousPathname) && isGuidePath(pathname)) return null;
    if (navigationType === 'PUSH' && explicitDirection === 'swipe-settled') return null;

    const tabDirection = directionBetween(previousDiscoveryTabIndex, currentDiscoveryTabIndex, isTabIndex);
    if (tabDirection) return tabDirection;

    const historyDirection = directionBetween(previousHistoryIndex, historyIndex, isHistoryIndex);
    if (navigationType === 'POP') return historyDirection ?? 'from-left';

    if (explicitDirection === 'from-left' || explicitDirection === 'from-right') return explicitDirection;

    // replace 이동은 기본적으로 전환하지 않는다 — 권한·세션 안전장치(남의 예약, 권한 없음, 이미 로그인됨),
    // 소셜 로그인 콜백처럼 사용자가 화면을 옮긴 게 아니기 때문이다. 사용자가 끝낸 흐름(로그아웃·탈퇴·가입 완료 → 홈,
    // 로그인 필요 → 로그인, 로그인 후 원래 가려던 곳)은 호출부가 의미에 맞는 방향을 reserveRouteMotion 으로 명시한다.
    if (navigationType === 'REPLACE') return null;

    return historyDirection ?? 'from-right';
};
