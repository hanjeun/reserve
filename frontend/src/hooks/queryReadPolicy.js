export const feedRead = key => key[0] === 'feed' && ['posts', 'post', 'author', 'regions'].includes(key[1]);
export const feedOwn = key => key[0] === 'feed' && key[1] === 'me' && key[2] === 'posts';
export const storeRead = key => key[0] === 'stores' && ['list', 'detail', 'my', 'regions'].includes(key[1]) && !key.includes('edit');
export const reservationRead = key => key[0] === 'reservations' && ['my', 'manage'].includes(key[1]);
export const systemNotificationRead = key => key[0] === 'chat' && (key[1] === 'unread' || key[1] === 'notifications');

/* 재연결은 지원하는 조회만 갱신하며 QR 발급·결제·관리자 감사 경로를 제외한다. */
export function isLiveReadQuery(query) {
    const key = query.queryKey;
    return feedRead(key) || feedOwn(key) || storeRead(key) || reservationRead(key) || systemNotificationRead(key)
        || key[0] === 'waiting-stores' || key[0] === 'waiting'
        || key[0] === 'reviews' || key[0] === 'favorites'
        || key[0] === 'public-promotions' && ['list', 'detail'].includes(key[1])
        || key[0] === 'store-news' && ['applications', 'application', 'me', 'detail', 'stores'].includes(key[1])
        || key[0] === 'feed' && key[1] === 'interactions' && !['config', 'reports', 'report', 'current'].includes(key[2]);
}

export const queryErrorStatus = error => Number(error?.status ?? error?.response?.status);
export const isReadAccessDenied = error => [401, 403, 404, 410].includes(queryErrorStatus(error));

export function clearDeniedQueryData(error, query) {
    const status = queryErrorStatus(error);
    const key = query.queryKey;
    const entityRead = key[0] === 'feed' && ['post', 'author'].includes(key[1])
        || key[0] === 'feed' && key[1] === 'interactions' && ['comments', 'replies', 'comment', 'status'].includes(key[2])
        || key[0] === 'reservations' && key[1] === 'qrToken' || key[0] === 'waitingQr'
        || ['public-promotions', 'store-news', 'stores'].includes(key[0]) && ['detail', 'application'].includes(key[1]);
    if ([401, 403].includes(status) || [404, 410].includes(status) && entityRead) {
        // 활성 쿼리를 초기화하면 재시도가 반복될 수 있어 오류 상태를 유지한다.
        query.setState({ data: undefined, dataUpdatedAt: 0 });
    }
}
