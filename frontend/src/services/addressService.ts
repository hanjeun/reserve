import api from '../api/axios';
import { API_ENDPOINTS } from '../constants';

type StoreAddress = {
    roadAddress: string;
    jibunAddress: string;
    zipCode: string;
    buildingName: string;
};

type MemberAddress = {
    road_address?: { address_name?: string; zone_no?: string; building_name?: string };
    address?: { address_name?: string };
    address_name?: string;
    x: string;
    y: string;
};

export async function searchStoreAddresses(query: string) {
    const rows = await api.post<StoreAddress[]>(API_ENDPOINTS.ADDRESS.STORE_SEARCH, { query });
    if (!Array.isArray(rows)) throw new Error('Invalid store address results');
    return rows.map(row => {
        if (typeof row?.roadAddress !== 'string' || !row.roadAddress.trim()
            || typeof row.zipCode !== 'string' || !/^\d{5}$/.test(row.zipCode)
            || (row.jibunAddress != null && typeof row.jibunAddress !== 'string')
            || (row.buildingName != null && typeof row.buildingName !== 'string')) {
            throw new Error('Invalid store address results');
        }
        return {
            roadAddress: row.roadAddress.trim(),
            jibunAddress: row.jibunAddress?.trim() ?? '',
            zipCode: row.zipCode,
            buildingName: row.buildingName?.trim() ?? '',
            latitude: null,
            longitude: null,
        };
    });
}

export async function searchMemberAddresses(query: string) {
    const data = await api.get<{ documents: MemberAddress[] }>(API_ENDPOINTS.ADDRESS.SEARCH, { params: { query } });
    const docs = data?.documents ?? [];
    if (!Array.isArray(docs)) throw new Error('Invalid address results');
    return docs.map(doc => ({
        roadAddress: doc.road_address?.address_name,
        jibunAddress: doc.address?.address_name ?? doc.address_name,
        zipCode: doc.road_address?.zone_no || '',
        buildingName: doc.road_address?.building_name || '',
        latitude: Number.parseFloat(doc.y),
        longitude: Number.parseFloat(doc.x),
    }));
}
