type ApiErrorInfo = {
    name?: string;
    code?: string;
    message?: string;
    status?: number;
    response?: { status?: number };
    retryAfterSeconds?: number;
    isServiceAdmissionRequired?: boolean;
    isOverloadRateLimited?: boolean;
    isReadRateLimited?: boolean;
    isResponseUnconfirmed?: boolean;
    isSessionExpired?: boolean;
    isStaleSession?: boolean;
};

export const apiErrorInfo = (error: unknown) =>
    error && typeof error === 'object' ? error as ApiErrorInfo : undefined;

export const isResponseUnconfirmed = (error: unknown) => {
    const failure = apiErrorInfo(error);
    return !failure?.isServiceAdmissionRequired && !failure?.isOverloadRateLimited
        && (failure?.isResponseUnconfirmed === true || [408, 500, 502, 503, 504].includes(failure?.status ?? 0));
};

export const handleApiError = (error: unknown, messageApi: { error: (message: string) => unknown },
    defaultMessage = '잠시 후 다시 시도해주세요.') => {
    const failure = apiErrorInfo(error);
    // 세션 만료 안내와 이전 세션의 응답은 중복 표시하지 않아요.
    if (failure?.isSessionExpired || failure?.isStaleSession) return;
    const msg = typeof error === 'string' ? error : failure?.message;
    messageApi.error(msg || defaultMessage);
};
