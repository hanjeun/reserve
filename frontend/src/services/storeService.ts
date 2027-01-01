import api from '../api/axios';
import { distanceSortParams } from '../utils/distanceSort';
import { publicPhotoForm } from '../utils/publicPhotoForm';
import { API_ENDPOINTS } from '../constants';
import type { Id, Page, PageParams } from './index';
import type { WaitingIntake } from './waitingService';

type ImageMeta = { url: string; width: number; height: number };
type BookingOpening = { opensAt: string; from: string; to: string; serverTime: number };
export type Store = {
    id: number; publicId: string; personalRegistration: boolean; name: string; description?: string | null;
    address: string; zipCode?: string | null; addressDetail?: string | null; latitude?: number | null; longitude?: number | null;
    phone?: string | null; category: string; serviceDomain: string; mainImageUrl?: string | null; squareListImage: boolean;
    mainImageWidth?: number | null; mainImageHeight?: number | null; detailImageUrls: string[]; detailImageMeta: ImageMeta[];
    keywords: string[]; openTime?: string | null; closeTime?: string | null; breakStartTime?: string | null;
    breakEndTime?: string | null; rating?: number | null; reviewCount: number; noShowDeposit?: number | null;
    fullRefundDays?: number | null; partialRefundDays?: number | null; partialRefundRate?: number | null;
    maxCapacityPerSlot?: number | null; autoApprovalEnabled?: boolean; autoCompletionEnabled?: boolean;
    serviceDurationMinutes?: number | null; bookingDeadlineHours?: number | null; paymentTimeoutMinutes?: number | null;
    reservationSlotMinutes?: number | null; bookingType: string; sessionTimes: string[]; openDate?: string | null;
    closeDate?: string | null; nearbyRadiusKm?: number | null; allowLatePayment?: boolean; allowDuplicateReservation?: boolean;
    emailNotificationEnabled?: boolean; imageAutoplayEnabled?: boolean; waitingIntakeMode: WaitingIntake;
    waitingPaused: boolean; waitingTeams: number; reservationEnabled: boolean; closedDays: number[]; closedDates: string[];
    maxAdvanceBookingDays?: number | null; bookingOpening?: BookingOpening | null; createdAt: string; ownerId?: number | null;
    verifiedBusiness: boolean; status: string; suspendedUntil?: string | null; suspendReason?: string | null;
};
type StoreQuery = PageParams & { keyword?: string; sort?: string; lat?: number | string; lng?: number | string; domain?: string; region?: string };
export type Region = { name: string; count: number; areas: { name: string; count: number }[] };
type ClosureReadiness = {
    unresolvedReservations: number; activeAdvertisements: number; unresolvedRefunds: number;
    openPaymentIssues: number; unfinishedWebhooks: number;
};
type DailyValue = { date: string; value: number };
type AdSummary = {
    adType: string; status: string; daysRemaining: number; impressionCount: number; clickCount: number;
    conversionCount: number; clickThroughRate: number; conversionRate: number;
};
type Statistics = {
    reservationTrend: DailyValue[]; statusBreakdown: Record<string, number>; averageRating: number | null;
    reviewCount: number; revenueTrend: DailyValue[]; totalDepositRevenue: number; adSummary: AdSummary | null;
};
type ComparisonRow = { storePublicId: string; storeName: string; reservations: number; completed: number };

const storeService = {
    createStore: async (formData: FormData) => api.post<Store>(API_ENDPOINTS.STORE.CREATE, await publicPhotoForm(formData)),
    updateStore: async (storeId: Id, formData: FormData) => api.put<Store>(API_ENDPOINTS.STORE.UPDATE(storeId), await publicPhotoForm(formData)),
    deleteStore: (storeId: Id) => api.delete<void>(API_ENDPOINTS.STORE.DELETE(storeId)),
    getActiveReservationsCount: (storeId: Id) => api.get<number>(API_ENDPOINTS.STORE.ACTIVE_RESERVATIONS_COUNT(storeId)),
    getClosureReadiness: (storeId: Id) => api.get<ClosureReadiness>(API_ENDPOINTS.STORE.CLOSURE_READINESS(storeId)),
    getStores: ({ keyword, sort, domain, region, page, size, lat, lng }: StoreQuery = {}, signal?: AbortSignal) => {
        const filters = { keyword, domain, region, page, size };
        if (sort === 'distance') {
            const position = distanceSortParams({ latitude: lat, longitude: lng });
            if (!position) return Promise.reject(new Error('위치를 확인하고 거리순을 다시 선택해주세요.'));
            return api.post<Page<Store>>(API_ENDPOINTS.STORE.LIST + '/distance', {
                ...filters, lat: Number(position.lat), lng: Number(position.lng),
            }, { signal, headers: { 'Cache-Control': 'no-store' } });
        }
        return api.get<Page<Store> | Store[]>(API_ENDPOINTS.STORE.LIST, { params: { ...filters, sort }, ...(signal ? { signal } : {}) });
    },
    getRegions: () => api.get<Region[]>(API_ENDPOINTS.STORE.REGIONS),
    getStoreById: (storeId: Id) => api.get<Store>(API_ENDPOINTS.STORE.DETAIL(storeId)),
    getStoreForEdit: (storeId: Id) => api.get<Store>(API_ENDPOINTS.STORE.EDIT(storeId)),
    getMyStores: (signal?: AbortSignal) => api.get<Store[]>(API_ENDPOINTS.STORE.MY_STORES, { signal }),
    getMyStoreComparison: (range: string, signal?: AbortSignal) => api.get<ComparisonRow[]>(API_ENDPOINTS.STORE.MY_STATISTICS, { params: { range }, signal }),
    toggleAutoApproval: (storeId: Id, enabled: boolean, expectedEnabled?: boolean) => api.patch<Store>(API_ENDPOINTS.STORE.AUTO_APPROVAL(storeId), null, {
        params: expectedEnabled === undefined ? { enabled } : { enabled, expectedEnabled },
    }),
    getStatistics: (storeId: Id, range = '30d') => api.get<Statistics>(API_ENDPOINTS.STORE.STATISTICS(storeId), { params: { range } }),
};

export default storeService;
