import { STORE_DETAIL_PATH } from './storePublicAddress';

export function selectedReviewId(search, legacyId) {
    const value = new URLSearchParams(search).get('reviewId') ?? legacyId;
    if (typeof value !== 'number' && (typeof value !== 'string' || !/^[1-9]\d*$/.test(value))) return null;
    const id = Number(value);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
}

const positions = new Map();
const entryKey = location => JSON.stringify([location.key, location.pathname, location.search]);
export const isReviewDetail = location => STORE_DETAIL_PATH.test(location.pathname)
    && selectedReviewId(location.search, location.state?.openReviewId) != null;

// 새 문서에서는 링크 대상을 다시 찾고, 같은 문서의 뒤로·앞으로 이동만 읽던 위치를 쓴다.
export const savedReviewPosition = location => positions.get(entryKey(location));

export function rememberReviewDeparture(previous, next, position) {
    if (!previous || previous.key === next.key || (!isReviewDetail(previous) && !isReviewDetail(next))) return false;
    const key = entryKey(previous);
    positions.delete(key);
    if (positions.size >= 32) positions.delete(positions.keys().next().value);
    positions.set(key, { ...position });
    return true;
}
