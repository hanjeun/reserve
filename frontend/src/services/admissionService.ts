import api from '../api/axios';

export type AdmissionScope = { storeId: number | string; date: string; time: string };

const BASE = '/api/reservations/admission';
const path = (id: string) => `${BASE}/${encodeURIComponent(id)}`;

const admissionService = {
    find: ({ storeId, date, time }: AdmissionScope, signal: AbortSignal): Promise<unknown> => api.get(BASE, { params: { storeId, date, time }, signal }),
    join: (id: string, signal: AbortSignal): Promise<unknown> => api.post(path(id), undefined, { signal }),
    status: (id: string, ticket: string, signal: AbortSignal): Promise<unknown> => api.post(`${path(id)}/status`, { ticket }, { signal }),
    cancel: (id: string, ticket: string, signal: AbortSignal): Promise<unknown> => api.delete(path(id), { data: { ticket }, signal }),
};

export default admissionService;
