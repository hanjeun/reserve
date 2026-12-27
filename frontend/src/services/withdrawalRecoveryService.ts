import api from '../api/axios';
import memberService from './memberService';
import type { Id } from './index';
import type { WaitingIntake } from './waitingService';

type Status = 'PREPARED' | 'AVAILABLE' | 'PENDING' | 'APPROVED' | 'REJECTED';
type RequestStatus = {
    id: string; status: Status; requestedAt: string | null; reviewedAt: string | null; expiresAt: string | null;
};
type QueueItem = { request: RequestStatus; applicantId: number; reviewerId: number | null; storeSetups: number };
type StoreSetup = {
    serviceDomain: string; bookingType: string; waitingIntakeMode: WaitingIntake; reservationEnabled: boolean;
    maxCapacityPerSlot: number | null; serviceDurationMinutes: number | null; reservationSlotMinutes: number | null;
    maxAdvanceBookingDays: number | null; bookingDeadlineHours: number | null; openTime: string | null;
    closeTime: string | null; breakStartTime: string | null; breakEndTime: string | null;
    closedDays: number[]; sessionTimes: string[];
};
type Snapshot = {
    stores: StoreSetup[]; completedReservations: number; otherClosedReservations: number;
    publishedPosts: number; draftPosts: number;
};

const base = '/api/member/withdrawal-recovery';
const adminBase = '/api/admin/withdrawal-recovery';
const memberScope = (memberId: Id, signal?: AbortSignal) => ({
    headers: { 'X-Reserve-Member-Id': String(memberId) }, signal, skipAuthRefresh: true,
});

export const WITHDRAWAL_RECOVERY_POLICY_KEY = ['withdrawal-recovery-policy'];
export const validWithdrawalCode = (value: string) => /^[A-Za-z0-9_-]{43}$/.test(value);
export const withdrawalLoginMethods = (memberId: Id | null | undefined, revision: number) => ({
    queryKey: ['withdrawal-login-methods', memberId, revision],
    queryFn: ({ signal }: { signal: AbortSignal }) => memberService.getLoginMethods(signal),
    staleTime: 5_000, gcTime: 0, retry: false,
});

const service = {
    policy: (signal?: AbortSignal) => api.get<{ enabled: boolean, retentionDays: number }>('/api/auth/withdrawal-recovery-policy', { signal, skipAuthRefresh: true }),
    prepare: (memberId: Id, signal?: AbortSignal) => api.post<{ code: string, confirmBy: string }>(base + '/prepare', undefined, memberScope(memberId, signal)),
    complete: (memberId: Id, value: string, signal?: AbortSignal) => api.post<void>(base + '/complete', { value }, memberScope(memberId, signal)),
    submit: (memberId: Id, value: string, signal?: AbortSignal) => api.post<RequestStatus>(base + '/requests', { value }, memberScope(memberId, signal)),
    requests: (memberId: Id, signal?: AbortSignal) => api.get<RequestStatus[]>(base + '/requests', memberScope(memberId, signal)),
    snapshot: (memberId: Id, id: string, signal?: AbortSignal) => api.get<Snapshot>(base + '/requests/' + id, memberScope(memberId, signal)),
    adminQueue: (memberId: Id, status: Status, page: number, signal?: AbortSignal) => api.get<{ items: QueueItem[], hasNext: boolean }>(adminBase, { ...memberScope(memberId, signal), params: { status, page } }),
    review: (memberId: Id, id: string, decision: 'APPROVE' | 'REJECT', signal?: AbortSignal) => api.post<RequestStatus>(adminBase + '/' + id + '/decision', { decision }, memberScope(memberId, signal)),
};

export default service;
