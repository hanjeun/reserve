const coordinateKey = /^(?:lat|lng|lon|latitude|longitude)$/i;

export function isLocationQuery(key: string) {
    // 공유 과정에서 중첩된 키만 제한적으로 풀고 다른 필터 값은 그대로 둬요.
    for (let pass = 0; pass <= 2; pass++) {
        key = key.normalize('NFKC').replace(/\p{Cf}/gu, '').trim();
        if (coordinateKey.test(key)) return true;
        if (pass === 2 || !key.includes('%')) return false;
        try {
            key = decodeURIComponent(key);
        } catch {
            return false;
        }
    }
    return false;
}

// 이전 공유 링크와 뒤로 가기로 복원된 주소를 라우터·관측 도구보다 먼저 정리한다.
export function clearLegacyLocationQuery() {
    const { pathname, search, hash } = window.location;
    if (!search || !/^\/stores\/*$/i.test(pathname)) return;
    const params = new URLSearchParams(search);
    const keys = [...params.keys()].filter(isLocationQuery);
    if (!keys.length) return;
    keys.forEach(key => params.delete(key));
    if (params.get('sort') === 'distance') params.set('sort', 'rating');
    history.replaceState(history.state, '', pathname + (params.size ? '?' + params : '') + hash);
}
