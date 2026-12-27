import api from '../api/axios';
import { API_ENDPOINTS } from '../constants';
import type { Id } from './index';

type FavoriteStatus = { isFavorite: boolean; favoriteCount: number };
type Favorite = {
    id: number; storeId: number; storePublicId: string; storeName: string; verifiedBusiness: boolean;
    storeDescription?: string | null; storeMainImageUrl?: string | null; squareListImage: boolean;
    storeMainImageWidth?: number | null; storeMainImageHeight?: number | null;
    storeCategory: string; storeRating?: number | null; createdAt: string;
};

const favoriteService = {
    /** 찜 토글 — { isFavorite: boolean } 반환 */
    toggle: (storeId: Id) => api.post<FavoriteStatus>(API_ENDPOINTS.FAVORITE.TOGGLE(storeId)),
    setSelected: (storeId: Id, selected: boolean) => api.put<FavoriteStatus>(API_ENDPOINTS.FAVORITE.STATUS(storeId), null, { params: { selected } }),

    /** 찜 상태 확인 — { isFavorite: boolean } 반환 */
    getStatus: (storeId: Id) => api.get<FavoriteStatus>(API_ENDPOINTS.FAVORITE.STATUS(storeId)),

    /** 내 찜 목록 */
    getMyFavorites: () => api.get<Favorite[]>(API_ENDPOINTS.FAVORITE.MY),
};

export default favoriteService;
