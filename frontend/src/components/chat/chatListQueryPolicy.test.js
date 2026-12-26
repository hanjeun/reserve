import { describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import {
    chatListErrorMessage,
    chatListQueryPolicy,
    shouldRetryChatList,
} from './chatListQueryPolicy';

const queryWith = error => ({ state: { error } });

describe('chat list automatic refetch policy', () => {
    it('refreshes a recently cached list on reopen despite the app-wide three-minute cache', async () => {
        const client = new QueryClient({ defaultOptions: { queries: { staleTime: 180000 } } });
        const key = ['chat', 'store-inbox'];
        client.setQueryData(key, [{ roomId: 12, unread: 0 }]);
        const load = vi.fn().mockResolvedValue([{ roomId: 12, unread: 1 }]);
        const observer = new QueryObserver(client, {
            queryKey: key, queryFn: load, ...chatListQueryPolicy,
        });
        const unsubscribe = observer.subscribe(() => {});
        try {
            await vi.waitFor(() => expect(observer.getCurrentResult().data).toEqual([{ roomId: 12, unread: 1 }]));
            expect(load).toHaveBeenCalledOnce();
        } finally {
            unsubscribe();
            client.clear();
        }
    });

    it('retries only one recoverable failure and never repeats permanent 4xx failures', () => {
        expect(chatListQueryPolicy.retry).toBe(shouldRetryChatList);
        expect(shouldRetryChatList(0, { status: 500 })).toBe(true);
        expect(shouldRetryChatList(1, { status: 500 })).toBe(false);
        expect(shouldRetryChatList(0, { status: 404 })).toBe(false);
        expect(shouldRetryChatList(0, { status: 429 })).toBe(false);
    });

    it.each([400, 401, 403, 404, 409, 410, 422])('stops automatic requests after HTTP %i without changing the error', status => {
        const error = Object.assign(new Error('실제 조회 오류'), { status });
        const query = queryWith(error);
        expect(chatListQueryPolicy.refetchInterval(query)).toBe(false);
        expect(chatListQueryPolicy.refetchOnWindowFocus(query)).toBe(false);
        expect(chatListQueryPolicy.refetchOnReconnect(query)).toBe(false);
        expect(query.state.error).toBe(error);
    });

    it.each([null, new Error('offline'), { status: 429 }, { status: 500 }, { status: 503 }])('retains scheduled recovery for transient errors: %s', error => {
        const query = queryWith(error);
        expect(chatListQueryPolicy.refetchInterval(query)).toBe(30000);
        expect(chatListQueryPolicy.refetchOnWindowFocus(query)).toBe(true);
        expect(chatListQueryPolicy.refetchOnReconnect(query)).toBe(true);
    });

    it('also recognizes an unnormalized Axios status and resumes after manual success clears the error', () => {
        const query = queryWith({ response: { status: 404 } });
        expect(chatListQueryPolicy.refetchInterval(query)).toBe(false);
        query.state.error = null;
        expect(chatListQueryPolicy.refetchInterval(query)).toBe(30000);
    });

    it('separates permission, route, throttling, server, and connection failures without exposing raw server text', () => {
        expect(chatListErrorMessage({ status: 403 })).toContain('권한');
        expect(chatListErrorMessage({ status: 404 })).toBe('요청한 대화 목록을 불러올 수 없어요. 잠시 후 다시 시도해주세요.');
        expect(chatListErrorMessage({ status: 429 })).toContain('제한');
        expect(chatListErrorMessage({ status: 500, message: 'private stack trace' })).toContain('서버에서');
        expect(chatListErrorMessage(new Error('서버에 연결할 수 없어요.'))).toContain('서버에 연결할 수 없어');
        expect(chatListErrorMessage({ status: 500, message: 'private stack trace' })).not.toContain('private');
    });
});
