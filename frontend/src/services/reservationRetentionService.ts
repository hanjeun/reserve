import api from '../api/axios';
import { API_ENDPOINTS } from '../constants';
import type { Reservation } from './reservationService';

type Purpose = 'DISPUTE' | 'CONTRACT' | 'LEGAL_REQUEST';
type Records = Array<Record<string, unknown>>;
type Evidence = { reservation: Reservation; consent: Records; payments: Records; refunds: Records };
type Hold = { active: boolean; caseReference: string; purpose: Purpose };

const paths = API_ENDPOINTS.RESERVATION_RETENTION;
export default {
    availability: () => api.get<Record<string, boolean>>(paths.AVAILABILITY),
    evidence: (id: number, purpose: Purpose) => api.post<Evidence>(paths.EVIDENCE(id), { purpose }),
    hold: (id: number, purpose: Purpose, caseReference: string) => api.post<Hold>(paths.HOLD(id), { purpose, caseReference }),
    release: (id: number, caseReference: string) => api.post<void>(paths.RELEASE(id), { caseReference }),
};
