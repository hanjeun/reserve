import { formatRegionLabel } from '../../constants/regions';

type Point = { x?: unknown; y?: unknown };
type Address = { address_name?: string; zone_no?: string } & Point;
type Result = Address & { road_address?: Address | null; address?: Address | null };

function coordinate(value: unknown, limit: number) {
    if (typeof value !== 'number' && (typeof value !== 'string' || !/^[+-]?\d+(?:\.\d+)?$/.test(value.trim()))) return null;
    const number = Number(value);
    return Number.isFinite(number) && number !== 0 && Math.abs(number) <= limit ? number : null;
}

export function markerPoint(latitude: unknown, longitude: unknown) {
    const lat = coordinate(latitude, 90);
    const lng = coordinate(longitude, 180);
    return lat != null && lng != null ? { lat, lng } : null;
}

function normalized(value?: string) {
    if (typeof value !== 'string' || !value.trim()) return '';
    return formatRegionLabel(value.trim().replace(/\s+/g, ' ')
        .replace(/^강원도 /, '강원 ').replace(/^전라북도 /, '전북 '));
}

export function kakaoAddressLink(address?: string | null) {
    const query = address?.trim();
    return query ? `https://map.kakao.com/link/search/${encodeURIComponent(query)}` : null;
}

// 지도는 카카오 응답에서만 복원한다. 동명 도로나 여러 건물이 겹치면 첫 결과를 임의로 쓰지 않는다.
export function resolveKakaoMarker(rows: Result[], address: string, zipCode?: string) {
    const target = normalized(address);
    if (!target || !Array.isArray(rows)) return null;
    const candidates = rows.flatMap(row => {
        if (!row || typeof row !== 'object') return [];
        const road = row.road_address;
        const zone = road?.zone_no;
        if (zipCode && zone && zone !== zipCode) return [];
        const roadName = normalized(road?.address_name);
        const parcelName = normalized(row.address?.address_name);
        const label = normalized(row.address_name);
        const matched = roadName === target ? road : parcelName === target ? row.address : null;
        // 대표 주소가 같아도 구조화된 주소가 다른 건물을 가리키면 사용하지 않아요.
        if (!matched && (roadName || parcelName || label !== target)) return [];
        const point = markerPoint(matched?.y, matched?.x)
            ?? (!label || label === target ? markerPoint(row.y, row.x) : null);
        return point ? [{ point, postalMatch: Boolean(zipCode && zone === zipCode) }] : [];
    });
    const confirmed = candidates.filter(candidate => candidate.postalMatch);
    const matches = confirmed.length ? confirmed : candidates;
    const first = matches[0]?.point;
    return first && matches.every(({ point }) => point.lat === first.lat && point.lng === first.lng) ? first : null;
}
