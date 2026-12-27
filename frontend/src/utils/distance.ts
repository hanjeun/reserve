type Coordinate = number | null | undefined;
type UserLocation = { latitude?: Coordinate; longitude?: Coordinate };

/*
 * 서버와 같은 Haversine 공식으로 동네 표시용 거리를 계산한다.
 */

const EARTH_RADIUS_KM = 6371;

/** 두 좌표 간 거리(km) — 하나라도 없으면 null */
export const haversineKm = (lat1: Coordinate, lng1: Coordinate, lat2: Coordinate, lng2: Coordinate) => {
    if (lat1 == null || lng1 == null || lat2 == null || lng2 == null) return null;
    const dLat = ((lat2 - lat1) * Math.PI) / 180;
    const dLng = ((lng2 - lng1) * Math.PI) / 180;
    const a =
        Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos((lat1 * Math.PI) / 180) *
        Math.cos((lat2 * Math.PI) / 180) *
        Math.sin(dLng / 2) * Math.sin(dLng / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return EARTH_RADIUS_KM * c;
};

/** "우리동네" 배지 기본 거리(km) — 가게가 개별 설정 안 해둘을 때만 사용 */
export const NEARBY_THRESHOLD_KM = 3;

/** userLocation({latitude,longitude})과 가게 좌표가 기준 거리(radiusKm, 없으면 기본값) 이내인지 — radiusKm은 가게마다 사장님이 직접 설정(1~10km, 0 = 배지 끄기) */
export const isNearby = (userLocation: UserLocation | null | undefined, storeLat: Coordinate, storeLng: Coordinate, radiusKm = NEARBY_THRESHOLD_KM) => {
    if (radiusKm <= 0) return false; // 사장님이 "없음"을 선택한 가게 — 거리와 무관하게 항상 미표시
    if (!userLocation?.latitude || !userLocation?.longitude) return false;
    const dist = haversineKm(userLocation.latitude, userLocation.longitude, storeLat, storeLng);
    return dist != null && dist <= radiusKm;
};
