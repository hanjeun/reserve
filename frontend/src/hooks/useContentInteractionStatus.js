import { useQuery } from '@tanstack/react-query';
import { interactionKeys } from './feedInteractionQueries';
import service from '../services/feedInteractionService';

export default function useContentInteractionStatus(type, targetId, enabled, initialStatus, pageUpdatedAt) {
    const fromPage = pageUpdatedAt > 0 && Boolean(initialStatus);
    const query = useQuery({ queryKey: interactionKeys.status(type, targetId),
        queryFn: ({ signal }) => service.status(type, targetId, signal), enabled: enabled && !fromPage,
        initialData: fromPage ? undefined : initialStatus, staleTime: 30_000, retry: false });
    const usePageStatus = fromPage && (!query.data || query.dataUpdatedAt < pageUpdatedAt);
    const status = fromPage ? { data: usePageStatus ? initialStatus : query.data, isError: false, isPending: false } : query;
    return { status, usePageStatus, refetch: query.refetch };
}
