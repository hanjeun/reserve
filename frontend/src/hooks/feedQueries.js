import { useQuery } from '@tanstack/react-query';
import feedService from '../services/feedService';

export const feedKeys = {
    all: () => ['feed'],
    config: () => ['feed', 'config'],
    regions: () => ['feed', 'regions'],
    list: params => ['feed', 'posts', params],
    detail: id => ['feed', 'post', id],
    profile: () => ['feed', 'me', 'profile'],
    mine: params => ['feed', 'me', 'posts', params],
    author: (id, viewer) => ['feed', 'author', id, viewer],
    authorActivity: (id, section, params, viewer) => ['feed', 'author', id, section, params, viewer],
    reports: params => ['admin', 'feed', 'reports', params],
    report: id => ['admin', 'feed', 'report', id],
    audit: params => ['admin', 'feed', 'audit', params],
};

export const useFeedConfig = (enabled = true) => useQuery({
    queryKey: feedKeys.config(), queryFn: ({ signal }) => feedService.config(signal),
    enabled, staleTime: 60_000, retry: false,
});

export const useFeedProfile = enabled => useQuery({
    queryKey: feedKeys.profile(), queryFn: ({ signal }) => feedService.myProfile(signal), enabled,
});

export const invalidateFeed = client => Promise.all([
    client.invalidateQueries({ queryKey: feedKeys.all() }),
    client.invalidateQueries({ queryKey: ['admin', 'feed'] }),
]);
