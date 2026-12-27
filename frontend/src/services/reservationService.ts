import api from '../api/axios';
import { API_ENDPOINTS } from '../constants';
import type { AxiosRequestConfig } from 'axios';
import type { ReservationWrite } from '../utils/reservationIdentity';

export type ReservationStatus = 'PENDING' | 'CONFIRMED' | 'COMPLETED' | 'REJECTED' | 'CANCELLED' | 'NO_SHOW' | 'UNCONFIRMED';
export type Reservation = {
    id: number; reservationCode: string; storeId: number; storePublicId: string; storeName: string;
    verifiedBusiness: boolean; personalRegistration: boolean; personalUseEnded: boolean; storeMainImageUrl?: string | null;
    memberId?: number | null; memberName?: string | null; memberEmail?: string | null;
    memberBadges?: { administrator: boolean; verifiedBusiness: boolean; pro: boolean } | null;
    reservationDate: string; reservationTime: string; guestCount: number; status: ReservationStatus;
    specialRequest?: string | null; rejectionReason?: string | null; cancelReason?: string | null;
    depositPaid?: boolean | null; depositAmount?: number | null; noShowDeposit?: number | null;
    checkedInAt?: string | null; manualVisitConfirmedAt?: string | null; usageEndsAt?: string | null;
    noShowAvailableAt?: string | null; autoCompletionEnabled?: boolean | null; attendanceRefundEnabled?: boolean | null;
    allowLatePayment?: boolean | null; paymentTimeoutMinutes?: number | null; paymentDeadline?: string | null;
    reviewId?: number | null; reviewWritten: boolean; personalInfoHidden: boolean;
    personalInfoVisibleUntil?: string | null; noShowRestrictionCorrectable: boolean;
};
export type ReservationQuery = {
    page?: number; size?: number; search?: string; status?: ReservationStatus | 'ALL' | ''; sort?: string; storeId?: Id;
};
export type CalendarDay = { date: string; status: 'PAST' | 'CLOSED' | 'OUT_OF_PERIOD' | 'NOT_OPEN_YET' | 'TOO_FAR' | 'FULL' | 'OPEN';
    totalSlots: number; openSlots: number; holiday: boolean };
export type CancellationResult = { paymentOutcome: 'SETTLED' | 'REFUND_PENDING' | 'REFUNDED' | 'UNCONFIRMED' | 'REVIEW_REQUIRED' };
export type ReservationPage = { content: Reservation[]; page?: { number: number; totalElements: number; totalPages: number };
    totalElements?: number; totalPages?: number; previousOrder?: Pick<ReservationQuery, 'sort' | 'page'> };
type Id = number | string;
type Slot = { time: string; available: boolean; remainingCapacity: number | null };
type Submit = ReservationWrite & { requestId: string; admissionTicket?: string | null };
type Recovery = { outcome: 'RESERVED'; reservation: Reservation } | { outcome: 'NOT_SUBMITTED' | 'CLOSED'; reservation?: null };
type Update = Partial<Pick<Reservation, 'reservationDate' | 'reservationTime' | 'guestCount' | 'specialRequest' | 'status'>>;
type CustomerQuery = { page?: number; size?: number; storeId?: Id; search?: string; filter?: string; sort?: string };
type Restriction = { reason: string } & ({ permanent: true; days?: never } | { days: number; permanent?: false });

const reservationService = {
    getMyReservations: (params: ReservationQuery = {}, signal?: AbortSignal) =>
        api.get<ReservationPage>(API_ENDPOINTS.RESERVATION.MY_RESERVATIONS, { params, ...(signal ? { signal } : {}) }),
    getMyCompletedForStore: (storeId: Id, reservationId?: Id | null, signal?: AbortSignal) =>
        api.get<Reservation | null>(API_ENDPOINTS.RESERVATION.MY_COMPLETED_FOR_STORE(storeId),
            { signal, ...(reservationId != null ? { params: { reservationId } } : {}) }),
    getPersonalSpace: (storeId: Id, date: string, signal?: AbortSignal) =>
        api.get<Array<Slot & { reservationCount: number; guestCount: number }>>(API_ENDPOINTS.RESERVATION.PERSONAL_SPACE, { params: { storeId, date }, signal }),
    getStoreReservations: (params: ReservationQuery = {}, signal?: AbortSignal) =>
        api.get<ReservationPage>(API_ENDPOINTS.RESERVATION.STORE_RESERVATIONS, { params, ...(signal ? { signal } : {}) }),
    removeReservation: (id: Id) => api.delete<void>(API_ENDPOINTS.RESERVATION.REMOVE(id)),
    getReservation: (id: Id) => api.get<Reservation>(API_ENDPOINTS.RESERVATION.DETAIL(id)),
    getEditStore: (id: Id, storePublicId: string, config: AxiosRequestConfig = {}) =>
        api.get<unknown>(`/api/reservations/${id}/edit-store`, { ...config, params: { storePublicId } }),
    getAvailability: (storeId: Id, date: string, signal?: AbortSignal) =>
        api.get<Slot[]>(API_ENDPOINTS.RESERVATION.AVAILABILITY, { params: { storeId, date }, signal }),
    getEditAvailability: (id: Id, storeId: Id, date: string, config: AxiosRequestConfig = {}) =>
        api.get<Slot[]>(`/api/reservations/${id}/availability`, { ...config, params: { storeId, date } }),
    getEditCalendar: (id: Id, storeId: Id, month: string, config: AxiosRequestConfig = {}) =>
        api.get<CalendarDay[]>(`/api/reservations/${id}/calendar`, { ...config, params: { storeId, month } }),
    createReservation: (data: Submit, config?: AxiosRequestConfig) =>
        api.post<Reservation>(API_ENDPOINTS.RESERVATION.CREATE, data, config),
    recoverReservation: (data: Submit, config: AxiosRequestConfig = {}) =>
        api.post<Recovery>('/api/reservations/requests/result', data, config),
    updateReservation: (id: Id, data: Update) => api.patch<Reservation>(API_ENDPOINTS.RESERVATION.UPDATE(id), data),
    cancelReservation: (id: Id) => api.patch<CancellationResult>(API_ENDPOINTS.RESERVATION.CANCEL(id)),
    approveReservation: (id: Id) => api.patch<void>(API_ENDPOINTS.RESERVATION.APPROVE(id)),
    rejectReservation: (id: Id, reason: string) => api.patch<void>(API_ENDPOINTS.RESERVATION.REJECT(id), { rejectionReason: reason }),
    // 사업자용 취소 — 서버가 전액 환불까지 함께 처리한다(가게 귀책이라 환불 정책을 타지 않는다)
    storeCancelReservation: (id: Id, reason: string) => api.patch<void>(API_ENDPOINTS.RESERVATION.STORE_CANCEL(id), { cancelReason: reason }),
    completeReservation: (id: Id) => api.patch<{ canUndo: boolean; refundRequested: boolean }>(API_ENDPOINTS.RESERVATION.COMPLETE(id)),
    undoApprove: (id: Id) => api.patch<void>(API_ENDPOINTS.RESERVATION.UNDO_APPROVE(id)),
    undoComplete: (id: Id) => api.patch<void>(API_ENDPOINTS.RESERVATION.UNDO_COMPLETE(id)),
    noShowReservation: (id: Id) => api.patch<void>(API_ENDPOINTS.RESERVATION.NO_SHOW(id)),
    undoNoShow: (id: Id) => api.patch<void>(API_ENDPOINTS.RESERVATION.UNDO_NO_SHOW(id)),
    getNoShowMembers: (storeId: Id, params: CustomerQuery, signal?: AbortSignal) =>
        api.get<unknown>(API_ENDPOINTS.RESERVATION.NO_SHOW_MEMBERS(storeId), { params, signal }),
    getBusinessCustomers: (params: CustomerQuery, signal?: AbortSignal) =>
        api.get<unknown>('/api/reservations/store/customers', { params, signal }),
    getBusinessCustomerHistory: (storeId: Id, memberId: Id, section: string, params: CustomerQuery, signal?: AbortSignal) =>
        api.get<unknown>(
            `/api/reservations/store/customers/${storeId}/${memberId}/${section}`, { params, signal }),
    restrictNoShowMember: (storeId: Id, memberId: Id, payload: Restriction) =>
        api.put<unknown>(API_ENDPOINTS.RESERVATION.LIMIT_NO_SHOW_MEMBER(storeId, memberId), payload),
    releaseNoShowMember: (storeId: Id, id: Id) => api.delete<void>(API_ENDPOINTS.RESERVATION.RELEASE_NO_SHOW_MEMBER(storeId, id)),
    getQrToken: (id: Id) => api.get<{ token: string }>(API_ENDPOINTS.RESERVATION.QR_TOKEN(id)),
    checkInByQr: (token: string, signal?: AbortSignal) => api.post<{ reservation: Reservation; alreadyCheckedIn: boolean }>(API_ENDPOINTS.RESERVATION.QR_CHECKIN, { token }, { signal }),
};

export default reservationService;
