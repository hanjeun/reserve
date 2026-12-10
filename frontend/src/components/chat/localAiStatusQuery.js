import api from '../../api/axios';

export default function localAiStatusQuery(memberId, sessionRevision) {
    return {
        queryKey: ['local-ai-status', memberId, sessionRevision],
        queryFn: ({ signal }) => api.get('/api/ai/status', { signal }),
        retry: false,
        staleTime: 30_000,
    };
}
