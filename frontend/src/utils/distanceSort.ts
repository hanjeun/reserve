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

/**
 * 거리순은 홈과 가게 목록 모두 같은 URL 계약을 사용한다.
 * 좌표는 3자리로 고정해 주소창·쿼리 캐시·서버 정렬 기준이 불필요하게 흔들리지 않게 한다.
 */
export const distanceSortParams = (location?: Location | null): DistanceSort | null => {
    if (!location || !hasDistanceCoordinates(location.latitude, location.longitude)) return null;

    return {
        sort: 'distance',
        lat: String(roundCoordinate(location.latitude)),
        lng: String(roundCoordinate(location.longitude)),
    };
};
