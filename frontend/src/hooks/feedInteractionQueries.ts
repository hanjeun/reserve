import { useQuery, type QueryClient } from '@tanstack/react-query';
import service from '../services/feedInteractionService';
import type { Id } from '../services';

export const interactionKeys = {
    all: () => ['feed', 'interactions'],
    config: () => ['feed', 'interactions', 'config'],
    status: (type: string, id: Id) => ['feed', 'interactions', 'status', type, id],
    mine: (params: Parameters<typeof service.mine>[0]) => ['feed', 'interactions', 'mine', params],
    comments: (id: Id) => ['feed', 'interactions', 'comments', id],
    replies: (id: Id) => ['feed', 'interactions', 'replies', id],
    comment: (id?: Id | null) => ['feed', 'interactions', 'comment', id],
    notifications: (params: Parameters<typeof service.notifications>[0]) => ['feed', 'interactions', 'notifications', params],
    notificationCount: () => ['feed', 'interactions', 'notifications', 'count'],
    reports: (params: Parameters<typeof service.reports>[0]) => ['admin', 'feed', 'comment-reports', params],
    report: (id: Id | null) => ['admin', 'feed', 'comment-report', id],
    current: (id?: Id | null) => ['admin', 'feed', 'comment', id],
};
export const useFeedInteractions = () => useQuery({ queryKey: interactionKeys.config(),
    queryFn: ({ signal }) => service.config(signal), staleTime: 60_000, retry: false });
export const invalidateInteractions = (client: QueryClient) => Promise.all([
    client.invalidateQueries({ queryKey: interactionKeys.all() }),
    client.invalidateQueries({ queryKey: ['feed', 'me', 'posts'] }),
    client.invalidateQueries({ queryKey: ['admin', 'feed'] }),
]);
