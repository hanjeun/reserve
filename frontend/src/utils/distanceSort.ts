import { currentSession } from '../api/sessionScope';

type Coordinate = number | string | null | undefined;
type Location = { latitude?: Coordinate; longitude?: Coordinate };
type DistanceSort = { sort: 'distance'; lat: string; lng: string };

const roundCoordinate = (value: Coordinate) => Math.round(Number(value) * 1000) / 1000;

const isCoordinate = (value: unknown, minimum: number, maximum: number) => {
    if (typeof value !== 'number' && (typeof value !== 'string' || !/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(value.trim()))) return false;
    const numericValue = Number(value);
    return Number.isFinite(numericValue) && numericValue >= minimum && numericValue <= maximum;
};

export const hasDistanceCoordinates = (latitude: unknown, longitude: unknown) => (
    isCoordinate(latitude, -90, 90) && isCoordinate(longitude, -180, 180)
);

// 홈과 가게 목록이 요청 본문에 넣는 위치는 소수점 세 자리까지만 사용한다.
export const distanceSortParams = (location?: Location | null): DistanceSort | null => {
    if (!location || !hasDistanceCoordinates(location.latitude, location.longitude)) return null;

    return {
        sort: 'distance',
        lat: String(roundCoordinate(location.latitude)),
        lng: String(roundCoordinate(location.longitude)),
    };
};

// 이동 기록과 조회 키에는 무작위 식별자만 남기고 탭 안에서 마지막으로 선택한 위치만 기억한다.
let selection: { key: string; params: DistanceSort } | undefined;
const clearSelection = () => { selection = undefined; };

export function rememberDistanceSort(params: DistanceSort) {
    const { signal } = currentSession();
    signal.addEventListener('abort', clearSelection, { once: true });
    selection = { key: crypto.randomUUID(), params };
    return { sort: params.sort, distanceKey: selection.key };
}

export const readDistanceSort = (key: unknown) => selection && selection.key === key ? selection.params : undefined;
