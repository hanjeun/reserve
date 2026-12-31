import type { Query, QueryKey } from '@tanstack/react-query';
import { apiErrorInfo } from '../utils/errorHandler';
import { isNetworkDisconnect } from '../utils/listErrorMessage';

export const matchesKey = (value: unknown, choices: readonly string[]) =>
    typeof value === 'string' && choices.includes(value);

export const feedRead = (key: QueryKey) => key[0] === 'feed' && matchesKey(key[1], ['posts', 'post', 'author', 'regions']);
export const feedOwn = (key: QueryKey) => key[0] === 'feed' && key[1] === 'me' && key[2] === 'posts';
export const storeRead = (key: QueryKey) => key[0] === 'stores' && matchesKey(key[1], ['list', 'detail', 'my', 'regions']) && !key.includes('edit');
export const reservationRead = (key: QueryKey) => key[0] === 'reservations' && matchesKey(key[1], ['my', 'manage']);
export const systemNotificationRead = (key: QueryKey) => key[0] === 'chat' && (key[1] === 'unread' || key[1] === 'notifications');

/* 재연결은 지원하는 조회만 갱신하며 QR 발급·결제·관리자 감사 경로를 제외한다. */
export function isLiveReadQuery(query: Pick<Query, 'queryKey'>) {
    const key = query.queryKey;
    return feedRead(key) || feedOwn(key) || storeRead(key) || reservationRead(key) || systemNotificationRead(key)
        || key[0] === 'waiting-stores' || key[0] === 'waiting'
        || key[0] === 'reviews' || key[0] === 'favorites'
        || key[0] === 'public-promotions' && matchesKey(key[1], ['list', 'detail'])
        || key[0] === 'store-news' && matchesKey(key[1], ['applications', 'application', 'me', 'detail', 'stores'])
        || key[0] === 'feed' && key[1] === 'interactions' && !matchesKey(key[2], ['config', 'reports', 'report', 'current']);
}

export const queryErrorStatus = (error: unknown) => {
    const failure = apiErrorInfo(error);
    return Number(failure?.status ?? failure?.response?.status);
};
export const isReadAccessDenied = (error: unknown) => [401, 403, 404, 410].includes(queryErrorStatus(error));

// 응답을 받지 못한 조회만 기본 재시도 뒤에 한 번 더 기다려요.
export function retryDirectoryRead(count: number, error: unknown) {
    const failure = apiErrorInfo(error);
    const status = queryErrorStatus(error);
    if (failure?.name === 'AbortError' || failure?.name === 'CanceledError' || failure?.code === 'ERR_CANCELED') return false;
    if ((status >= 400 && status < 500 && status !== 408) || failure?.retryAfterSeconds != null
        || failure?.isOverloadRateLimited || failure?.isReadRateLimited
        || failure?.isSessionExpired || failure?.isStaleSession || failure?.isServiceAdmissionRequired) return false;
    return count === 0 || (count === 1 && !status && isNetworkDisconnect(error));
}

export function clearDeniedQueryData(error: unknown, query: Pick<Query, 'queryKey' | 'setState'>) {
    const status = queryErrorStatus(error);
    const key = query.queryKey;
    const entityRead = key[0] === 'feed' && matchesKey(key[1], ['post', 'author'])
        || key[0] === 'feed' && key[1] === 'interactions' && matchesKey(key[2], ['comments', 'replies', 'comment', 'status'])
        || key[0] === 'reservations' && key[1] === 'qrToken' || key[0] === 'waitingQr'
        || matchesKey(key[0], ['public-promotions', 'store-news', 'stores']) && matchesKey(key[1], ['detail', 'application']);
    if ([401, 403].includes(status) || [404, 410].includes(status) && entityRead) {
        // 활성 쿼리를 초기화하면 재시도가 반복될 수 있어 오류 상태를 유지한다.
        query.setState({ data: undefined, dataUpdatedAt: 0 });
    }
}
