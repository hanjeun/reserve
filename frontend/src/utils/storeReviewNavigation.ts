import { STORE_DETAIL_PATH } from './storePublicAddress';

type ReviewLocation = {
    key: string; pathname: string; search: string; state?: { openReviewId?: unknown } | null;
};
type Position = { left: number; top: number };

export function selectedReviewId(search: string, legacyId?: unknown) {
    const value = new URLSearchParams(search).get('reviewId') ?? legacyId;
    if (typeof value !== 'number' && (typeof value !== 'string' || !/^[1-9]\d*$/.test(value))) return null;
    const id = Number(value);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
}

const positions = new Map<string, Position>();
const entryKey = (location: ReviewLocation) => JSON.stringify([location.key, location.pathname, location.search]);
export const isReviewDetail = (location: ReviewLocation) => STORE_DETAIL_PATH.test(location.pathname)
    && selectedReviewId(location.search, location.state?.openReviewId) != null;

// 새 문서에서는 링크 대상을 다시 찾고, 같은 문서의 뒤로·앞으로 이동만 읽던 위치를 쓴다.
export const savedReviewPosition = (location: ReviewLocation) => positions.get(entryKey(location));

export function rememberReviewDeparture(previous: ReviewLocation | null | undefined, next: ReviewLocation, position: Position) {
    if (!previous || previous.key === next.key || (!isReviewDetail(previous) && !isReviewDetail(next))) return false;
    const key = entryKey(previous);
    positions.delete(key);
    if (positions.size >= 32) positions.delete(positions.keys().next().value!);
    positions.set(key, { ...position });
    return true;
}
