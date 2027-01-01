const coordinateKey = /^(?:lat|lng|lon|latitude|longitude)$/i;

export const isLocationQuery = (key: string) => coordinateKey.test(key);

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
