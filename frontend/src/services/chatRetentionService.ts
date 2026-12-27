import api from '../api/axios';
import type { Id } from './index';

type RetentionPolicy = {
    ordinaryDays: number; legacyGraceDays: number; noticePublishedAt: string | null;
    effectiveAt: string | null; enabled: boolean; active: boolean;
};
type RetentionUpdate = {
    revision: number; category: string; hold: boolean; retentionBasisAt?: string | null; note?: string | null;
};
type Retention = RetentionUpdate & {
    reportId: number; minimumRetentionUntil: string | null; changedByMemberId: number | null; changedAt: string | null;
};

const chatRetentionService = {
    policy: () => api.get<RetentionPolicy>('/api/chat/retention-policy', { skipAuthRefresh: true }),
    get: (reportId: Id) => api.get<Retention>(`/api/admin/chat/reports/${reportId}/retention`),
    update: (reportId: Id, data: RetentionUpdate) => api.patch<Retention>(`/api/admin/chat/reports/${reportId}/retention`, data),
};

export default chatRetentionService;
