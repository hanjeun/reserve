import api from '../api/axios';
import { API_ENDPOINTS } from '../constants/api';
import { normalizeListPage } from '../utils/listResponse';
import type { AxiosRequestConfig } from 'axios';

export type WaitingStatus = 'WAITING' | 'CALLED' | 'SEATED' | 'CANCELLED';
export type WaitingIntake = 'OFF' | 'ONSITE' | 'REMOTE' | 'BOTH';
export type WaitingEntry = {
    id: number; storeId: number; businessDate: string; entryNumber: number; displayName: string;
    partySize: number; status: WaitingStatus; createdAt: string; calledAt?: string | null; finishedAt?: string | null;
};
export type WaitingStore = { id: number; publicId: string; name: string; waitingIntakeMode: WaitingIntake;
    waitingPaused: boolean; waitingTeams: number };
export type MyWaiting = { entry: WaitingEntry; storeName: string; storeImageUrl?: string | null; storeImageWidth?: number | null;
    storeImageHeight?: number | null; teamsAhead: number; storePublicId: string };
export type WaitingQr = { token: string; expiresAt: string; storePublicId: string };
export type WaitingPolicy = { noticePublishedAt: string | null; intakeReady: boolean; finishedRecordRetentionDays: number };
type Board = { storeId: number; businessDate: string; entries: WaitingEntry[]; waitingPaused: boolean; waitingIntakeMode: WaitingIntake };
type Page<T> = { content: T[]; page?: { number: number; totalPages: number; totalElements: number }; last?: boolean;
    totalPages?: number; totalElements?: number };
type NewEntry = { partySize: number; clientRequestId: string };
type Join = NewEntry & { onsiteToken?: string | null; privacyAgreed: boolean; privacyNoticePublishedAt: string };
type StoreFilters = { keyword?: string; region?: string; status?: 'ALL' | 'PAUSED' | 'OPEN'; sort?: string; page?: number; size?: number };
type MyFilters = { keyword?: string; status?: WaitingStatus | 'ALL'; sort?: 'recent' | 'oldest' };

const waitingService = {
    getRetentionPolicy: ({ signal }: { signal?: AbortSignal } = {}) => {
        const config: AxiosRequestConfig & { skipAuthRefresh: boolean } = { signal, skipAuthRefresh: true };
        return api.get<WaitingPolicy>(API_ENDPOINTS.WAITING.RETENTION_POLICY, config);
    },
    getBoard: (storeId: number, signal?: AbortSignal) => api.get<Board>(API_ENDPOINTS.WAITING.BOARD(storeId), { signal }).then(board => {
        if (board?.storeId !== storeId || !Array.isArray(board.entries)
                || board.entries.some(entry => entry?.storeId !== storeId)) {
            throw new Error('대기 명단의 응답 형식을 확인할 수 없어요.');
        }
        return board;
    }),
    create: (storeId: number, body: NewEntry & { displayName?: string }, signal?: AbortSignal) =>
        api.post<WaitingEntry>(API_ENDPOINTS.WAITING.BOARD(storeId), body, { signal }),
    updateIntake: (storeId: number, paused: boolean, signal?: AbortSignal) =>
        api.patch<Board>(`${API_ENDPOINTS.WAITING.BOARD(storeId)}/intake`, { paused }, { signal }),
    updateStatus: (storeId: number, entryId: number, status: WaitingStatus, signal?: AbortSignal) => api.patch<WaitingEntry>(
        API_ENDPOINTS.WAITING.STATUS(storeId, entryId), { status }, { signal }),
    getStores: ({ region, ...params }: StoreFilters = {}, signal?: AbortSignal): Promise<Page<WaitingStore>> => api.get<Page<WaitingStore> | WaitingStore[] | null>(API_ENDPOINTS.WAITING.STORES, {
        params: { ...params, ...(region && region !== 'all' ? { region } : {}) }, signal,
    }).then(normalizeListPage),
    getMine: (page: number, signal?: AbortSignal, { keyword, status, sort }: MyFilters = {}): Promise<Page<MyWaiting>> => api.get<Page<MyWaiting> | MyWaiting[] | null>(API_ENDPOINTS.WAITING.MY, {
        params: { page, size: 20,
            ...(keyword ? { keyword } : {}), ...(status ? { status } : {}), ...(sort ? { sort } : {}) }, signal,
    }).then(normalizeListPage),
    join: (storeId: number, body: Join, signal?: AbortSignal) =>
        api.post<WaitingEntry>(API_ENDPOINTS.WAITING.JOIN(storeId), body, { signal }),
    cancel: (entryId: number, signal?: AbortSignal) => api.post<WaitingEntry>(API_ENDPOINTS.WAITING.CANCEL(entryId), undefined, { signal }),
    remove: (entryId: number, signal?: AbortSignal) => api.delete<void>(API_ENDPOINTS.WAITING.REMOVE(entryId), { signal }),
    getEntryQr: (entryId: number, signal?: AbortSignal) => api.get<WaitingQr>(API_ENDPOINTS.WAITING.ENTRY_QR(entryId), { signal }),
    getOnsiteQr: (storeId: number, signal?: AbortSignal) => api.get<WaitingQr>(API_ENDPOINTS.WAITING.ONSITE_QR(storeId), { signal }),
    checkInByQr: (token: string, signal?: AbortSignal) => api.post<{ entry: WaitingEntry; alreadyCheckedIn: boolean }>(API_ENDPOINTS.WAITING.CHECKIN, { token }, { signal }),
};

export default waitingService;
