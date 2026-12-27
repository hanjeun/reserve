import { useQuery, type QueryClient } from '@tanstack/react-query';
import storeNewsService from '../services/storeNewsService';
import type { Id } from '../services';
import { benefitKeys } from './queryKeys';
import { interactionKeys } from './feedInteractionQueries';

export const storeNewsKeys = {
    all: () => ['store-news'],
    applications: (params: Parameters<typeof storeNewsService.applications>[0]) => ['store-news', 'applications', params],
    application: (id: Id | null) => ['store-news', 'application', id],
    config: () => ['store-news', 'config'],
    stores: () => ['store-news', 'stores'],
    mine: (params: Parameters<typeof storeNewsService.mine>[0]) => ['store-news', 'me', params],
    detail: (id?: Id | null) => ['store-news', 'detail', id],
};
export const useStoreNewsConfig = (enabled?: boolean) => useQuery({ queryKey: storeNewsKeys.config(),
    queryFn: ({ signal }) => storeNewsService.config(signal), enabled, staleTime: 60_000, retry: false });
export const invalidateStoreNews = (client: QueryClient, { metadata = true } = {}) => Promise.all([
    client.invalidateQueries({ queryKey: storeNewsKeys.all(), predicate: query => metadata || !['config', 'stores'].includes(query.queryKey[1] as string) }),
    client.invalidateQueries({ queryKey: benefitKeys.all() }),
    client.invalidateQueries({ queryKey: ['admin', 'feed'] }),
    client.invalidateQueries({ queryKey: interactionKeys.all(), predicate: query => query.queryKey[2] === 'mine'
        || query.queryKey[2] === 'status' && query.queryKey[3] === 'NEWS' }),
]);
