import { useQuery, type QueryClient } from '@tanstack/react-query';
import feedService from '../services/feedService';
import { retryDirectoryRead } from './queryReadPolicy';
import type { Id } from '../services';

export const feedKeys = {
    all: () => ['feed'],
    config: () => ['feed', 'config'],
    regions: () => ['feed', 'regions'],
    list: (params: Parameters<typeof feedService.list>[0]) => ['feed', 'posts', params],
    detail: (id: Id | undefined) => ['feed', 'post', id],
    profile: () => ['feed', 'me', 'profile'],
    mine: (params: Parameters<typeof feedService.myPosts>[0]) => ['feed', 'me', 'posts', params],
    author: (id: string | undefined, viewer: string) => ['feed', 'author', id, viewer],
    authorActivity: (id: string | undefined, section: string, params: Parameters<typeof feedService.authorStores>[1], viewer: string) =>
        ['feed', 'author', id, section, params, viewer],
    reports: (params: Parameters<typeof feedService.reports>[0]) => ['admin', 'feed', 'reports', params],
    report: (id: Id | null) => ['admin', 'feed', 'report', id],
    audit: (params: Parameters<typeof feedService.audit>[0]) => ['admin', 'feed', 'audit', params],
};

export const useFeedConfig = (enabled = true) => useQuery({
    queryKey: feedKeys.config(), queryFn: ({ signal }) => feedService.config(signal),
    enabled, staleTime: 60_000, retry: false,
});

export const useFeedProfile = (enabled?: boolean) => useQuery({
    queryKey: feedKeys.profile(), queryFn: ({ signal }) => feedService.myProfile(signal), enabled, retry: retryDirectoryRead,
});

export const invalidateFeed = (client: QueryClient) => Promise.all([
    client.invalidateQueries({ queryKey: feedKeys.all() }),
    client.invalidateQueries({ queryKey: ['admin', 'feed'] }),
]);
