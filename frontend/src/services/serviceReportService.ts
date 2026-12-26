import api from '../api/axios';
import type { Id, Page, PageParams } from './index';

type Submission = { type: string; targetId: Id; reason: string; details?: string };
type Receipt = {
    id: number; targetType: string; targetId: number; status: string; createdAt: string;
    decisionNote: string | null; reviewedAt: string | null; revision: number;
};
type QueueRow = {
    id: number; reportType: string; targetId: number; storeName: string | null; reason: string;
    status: string; createdAt: string; reviewedBy: number | null;
};
type HistoryEntry = {
    id: number; actorId: number | null; kind: string; reason: string | null;
    details: string | null; evidence: string | null; createdAt: string;
};
type CaseDetail = {
    report: Receipt; history: Page<HistoryEntry>; reviewExists: boolean; reviewHidden: boolean;
    reservation: { code: string; status: string; checkedInAt: string | null; paymentStatuses: string[] } | null;
};
type QueueQuery = PageParams & { type?: string; status?: string };
type Decision = { result: string; note: string; revision: number };

const REPORTS = '/api/service-reports';
const ADMIN_QUEUE = '/api/admin/report-queue';

export default {
    submit: (body: Submission) => api.post<Receipt>(REPORTS, body),
    mine: (params: PageParams, signal?: AbortSignal) => api.get<Page<Receipt>>(`${REPORTS}/mine`, { params, signal }),
    appeal: (id: Id, body: { details: string, revision: number }) => api.post<Receipt>(`${REPORTS}/${id}/appeal`, body),
    adminList: (params: QueueQuery, signal?: AbortSignal) => api.get<Page<QueueRow>>(ADMIN_QUEUE, { params, signal }),
    adminDetail: (id: Id, params: PageParams, signal?: AbortSignal) => api.get<CaseDetail>(`${ADMIN_QUEUE}/${id}`, { params, signal }),
    decide: (id: Id, body: Decision) => api.patch<Receipt>(`${ADMIN_QUEUE}/${id}`, body),
};
