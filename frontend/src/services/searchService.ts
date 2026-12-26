import api from '../api/axios';
import { SEARCH_GROUP_LIMIT } from '../constants/searchCatalog';
import { normalizeSearchResponse, type SearchPage } from '../utils/searchResults';
import type { SearchFilters } from '../utils/searchUnderstanding';
import { normalizeWorkspaceResponse } from '../utils/workspaceSearch';
import type { Reservation } from './reservationService';
import type { MyWaiting } from './waitingService';

export type { SearchItem, SearchPage } from '../utils/searchResults';
type WorkspaceQuery = Parameters<typeof normalizeWorkspaceResponse>;

const searchParams = (keyword: string, filters?: SearchFilters) => ({ keyword, limit: SEARCH_GROUP_LIMIT,
    ...(filters ? { scope: filters.scope, term: filters.term, ...(filters.date ? { date: filters.date } : {}),
        ...(filters.region ? { region: filters.region } : {}) } : {}) });

export default {
    public: (keyword: string, signal: AbortSignal, filters?: SearchFilters): Promise<SearchPage> => {
        const config = { params: searchParams(keyword, filters), signal, skipAuthRefresh: true };
        return api.get<unknown>('/api/search', config)
            .then(response => normalizeSearchResponse(response, keyword, ['stores', 'benefits', 'feed']));
    },
    personal: (keyword: string, signal: AbortSignal, role?: string, filters?: SearchFilters): Promise<SearchPage> =>
        api.get<unknown>('/api/search/me', { params: searchParams(keyword, filters), signal })
        .then(response => normalizeSearchResponse(response, keyword, ['reservations', 'waiting', 'messages'], role)),
    workspace: (keyword: string, scope: WorkspaceQuery[3], signal: AbortSignal, role: WorkspaceQuery[2]) =>
        api.post<unknown>('/api/search/workspace', { keyword, scope }, { signal })
        .then(data => normalizeWorkspaceResponse(data, keyword, role, scope)),
    reservation: (id: number, signal: AbortSignal) => api.get<Reservation>(`/api/reservations/${id}`, { signal }),
    waiting: (id: number, signal: AbortSignal) => api.get<MyWaiting>(`/api/waiting/my/${id}`, { signal }),
};
