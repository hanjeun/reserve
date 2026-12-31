import axios, { type AxiosRequestConfig, type InternalAxiosRequestConfig } from 'axios';
import { currentSession, assertCurrentSession, sessionFailure, StaleSessionError } from './sessionScope';
import { refreshSessionOnce } from './sessionRefresh';
import { skeletonDelayInterceptor } from '../utils/skeletonDelay';
import { canonicalApiPath, versionedApiUrl } from './apiVersion';
import { startRequestDelay, finishRequestDelay } from './requestDelay';
import { ServiceAdmissionRequiredError, observeServiceAdmission, isServiceAdmissionBlocked,
    notifyServiceAdmission, waitForServiceAdmission } from './serviceAdmissionGate';
import { assertOverloadCooldown, observeOverloadCooldown, observeReadRateCooldown, retryAfterSeconds } from './overloadCooldown';

declare module 'axios' {
    interface AxiosRequestConfig {
        skipAuthRefresh?: boolean;
        chatAttachmentCache?: boolean;
        _sessionEpoch?: number;
        _retry?: boolean;
        _serviceAdmissionRetry?: boolean;
    }
}

type SessionRequest = InternalAxiosRequestConfig & { _sessionEpoch: number; signal?: AbortSignal };
type ApiFailure = Error & {
    isResponseUnconfirmed?: boolean;
    data?: unknown;
    status?: number;
    retryAfterSeconds?: number;
};
type HttpFailure = {
    config?: SessionRequest;
    response?: {
        config?: SessionRequest;
        status: number;
        data?: { message?: string; data?: { code?: string; mode?: string } } | null;
        headers?: { get?: (key: string) => unknown; 'retry-after'?: unknown; 'Retry-After'?: unknown };
    };
    code?: string;
    name?: string;
    request?: unknown;
    isServiceAdmissionRequired?: boolean;
    isOverloadRateLimited?: boolean;
    isReadRateLimited?: boolean;
};

function isStream(value: unknown): value is ReadableStream<Uint8Array> {
    return !!value && typeof value === 'object' && 'getReader' in value && typeof value.getReader === 'function';
}

const instance = axios.create({
    baseURL: import.meta.env.VITE_API_BASE_URL,
    withCredentials: true,  // 쿠키 자동 전송 (access_token, refresh_token)
    timeout: 30000,         // 30초 (이미지 업로드 등 대용량 요청 대비)
});

const cookieAbsent = () => false;

// 같은 출처의 기본 요청에서 쿠키가 없을 때만 Axios의 동기식 재조회를 생략해요.
// 재인증 뒤에는 쿠키가 달라질 수 있으므로 이전 요청의 판단을 재사용하지 않아요.
async function checkRequestCookie(config: InternalAxiosRequestConfig) {
    if (config.withXSRFToken === cookieAbsent) delete config.withXSRFToken;
    if (config.withXSRFToken != null || !config.xsrfCookieName || !config.xsrfHeaderName
        || !config.url?.startsWith('/api/')) return;
    let timer: number | undefined;
    try {
        if (!window.cookieStore || new URL(config.baseURL || '/', location.href).origin !== location.origin) return;
        // 브라우저 저장소가 지연돼도 네트워크 요청을 계속 대기시키지 않아요.
        const cookie = await Promise.race([
            window.cookieStore.get(config.xsrfCookieName),
            new Promise<void>(resolve => { timer = window.setTimeout(resolve, 50); }),
        ]);
        if (cookie === null) config.withXSRFToken = cookieAbsent;
    } catch {
        // 브라우저가 비동기 조회를 지원하지 않거나 거절하면 Axios의 기본 처리를 유지해요.
    } finally {
        if (timer !== undefined) window.clearTimeout(timer);
    }
}

// 세션 만료 전용 에러 클래스
class SessionExpiredError extends Error {
    readonly status = 401;
    readonly isSessionExpired = true;

    constructor() {
        super('다시 로그인해주세요.');
        this.name = 'SessionExpiredError';
    }
}

// 인증 관련 엔드포인트 목록 (refresh 재시도 제외 대상)
const AUTH_BYPASS_ROUTES = [
    '/api/auth/login',
    '/api/auth/mfa',
    '/api/auth/signup',
    '/api/password-reset',
    '/api/email',
];

const isAuthEndpoint = (url?: string) => {
    const path = canonicalApiPath(url);
    return AUTH_BYPASS_ROUTES.some(route => path === route || path.startsWith(`${route}/`));
};

// 상태 코드별 기본 에러 메시지
const getStatusMessage = (status: number) => {
    if (status === 403) return '권한이 없어요.';
    if (status === 404) return '정보를 찾을 수 없어요.';
    if (status === 409) return '이미 사용 중이에요.';
    if (status === 429) return '잠시 후 다시 시도해주세요.';
    if (status >= 500) return '서버 오류가 발생했어요.';
    return '요청에 실패했어요.';
};

const transportFailure = (message: string, error: HttpFailure) => {
    const failure: ApiFailure = new Error(message);
    if (error.request || ['ECONNABORTED', 'ETIMEDOUT', 'ERR_NETWORK'].includes(error.code ?? '')) {
        failure.isResponseUnconfirmed = true;
    }
    return failure;
};

const expireRequestSession = (request: SessionRequest) => {
    const scope = request._sessionEpoch;
    assertCurrentSession(scope);
    if (canonicalApiPath(request.url) !== '/api/member/me') {
        globalThis.dispatchEvent(new CustomEvent('reserve:session-expired', { detail: { epoch: scope } }));
    }
    return new SessionExpiredError();
};

// 401 처리: 토큰 재발급 또는 대기열 처리
const handle401 = async (originalRequest: SessionRequest) => {
    const scope = originalRequest._sessionEpoch;
    assertCurrentSession(scope);
    originalRequest._retry = true;
    try {
        await refreshSessionOnce(scope, () => instance.post('/api/auth/refresh', undefined, { _sessionEpoch: scope }));
        assertCurrentSession(scope);
        return instance(originalRequest);
    } catch (error) {
        // 이전 계정의 refresh 실패가 새 계정의 세션·요청을 바꾸지 않게 한다.
        assertCurrentSession(scope);
        const { status } = sessionFailure(error);
        if (status !== 401 && status !== 403) throw error;
        // 공개 화면의 이동은 보호 라우트에 맡기고 현재 세션의 개인 상태만 비워요.
        throw expireRequestSession(originalRequest);
    }
};

instance.interceptors.request.use(
    async (request) => {
        const session = currentSession();
        const epoch = request._sessionEpoch ?? session.epoch;
        assertCurrentSession(epoch);
        const signal = request.signal ? AbortSignal.any([request.signal as AbortSignal, session.signal]) : session.signal;
        const config = Object.assign(request, { _sessionEpoch: epoch, signal });
        assertOverloadCooldown(config);
        if (isServiceAdmissionBlocked(config)) {
            notifyServiceAdmission(config);
            if (!['get', 'head'].includes((config.method || 'get').toLowerCase())) throw new ServiceAdmissionRequiredError();
            await waitForServiceAdmission(config._sessionEpoch, config.signal);
            assertCurrentSession(config._sessionEpoch);
        }
        config.url = versionedApiUrl(config.url);
        startRequestDelay(config);
        await skeletonDelayInterceptor(config);
        await checkRequestCookie(config);
        assertCurrentSession(config._sessionEpoch);
        if (!(config.data instanceof FormData)) {
            config.headers['Content-Type'] = 'application/json';
        }
        return config;
    },
    (error) => { throw error; }
);

instance.interceptors.response.use(
    (response) => {
        const request = response.config as SessionRequest;
        finishRequestDelay(request);
        assertCurrentSession(request._sessionEpoch);

        if (response.config.chatAttachmentCache) {
            const cacheKey = response.headers['x-chat-cache-key'];
            if (response.config.method?.toLowerCase() === 'head') return cacheKey ?? null;
            if (response.data instanceof Blob) return { blob: response.data, cacheKey };
        }
        if (response.status === 204 || response.config.method?.toLowerCase() === 'head') return null;
        // 인증·세션 관문을 통과한 다운로드는 Blob 본문으로 반환한다.
        if (response.config.responseType === 'blob' && response.data instanceof Blob) return response.data;
        if (response.config.responseType === 'stream' && isStream(response.data)) {
            const type = response.headers['content-type'];
            if (typeof type === 'string' && type.split(';')[0].trim() === 'application/x-ndjson') return response.data;
            void response.data.cancel().catch(() => {});
            throw Object.assign(new Error('서버 응답 형식을 확인할 수 없어요.'), { isResponseUnconfirmed: true });
        }
        const res = response.data;
        if (!res || typeof res !== 'object') {
            throw Object.assign(new Error('서버 응답 형식을 확인할 수 없어요.'), { isResponseUnconfirmed: true });
        }
        if (res.success) return res.data;
        const failure: ApiFailure = new Error(res.message ?? '요청에 실패했어요.');
        if (res.success !== false) failure.isResponseUnconfirmed = true;
        throw failure;
    },
    async (error: HttpFailure) => {
        finishRequestDelay(error?.config ?? error?.response?.config);
        if (error instanceof StaleSessionError || error?.isServiceAdmissionRequired || error?.isOverloadRateLimited || error?.isReadRateLimited || error?.name === 'AbortError') throw error;
        const originalRequest = error.config;
        if (originalRequest?._sessionEpoch != null) assertCurrentSession(originalRequest._sessionEpoch);
        if (axios.isCancel(error)) throw error;

        // 스트림을 열기 전 거절된 요청도 같은 인증·입장·호출 한도 응답을 사용한다.
        if (originalRequest?.responseType === 'stream' && error.response && isStream(error.response.data)) {
            try { error.response.data = await new Response(error.response.data).json(); }
            catch { error.response.data = null; }
            assertCurrentSession(originalRequest._sessionEpoch);
        }
        const gate = error.response?.data?.data;
        if (error.response && [429, 503].includes(error.response.status) && originalRequest
            && canonicalApiPath(originalRequest.url) !== '/api/service-admission'
            && observeServiceAdmission(originalRequest, gate)) {
            // 조회만 재개하며 거절된 쓰기는 자동 재실행하지 않는다.
            if (['get', 'head'].includes((originalRequest.method || 'get').toLowerCase()) && !originalRequest._serviceAdmissionRetry) {
                await waitForServiceAdmission(originalRequest._sessionEpoch, originalRequest.signal);
                assertCurrentSession(originalRequest._sessionEpoch);
                return instance({ ...originalRequest, _serviceAdmissionRetry: true });
            }
            throw Object.assign(new ServiceAdmissionRequiredError(error.response.data?.message), {
                status: error.response.status, data: gate,
            });
        }

        if (
            error.response?.status === 401 &&
            originalRequest &&
            !originalRequest.skipAuthRefresh &&
            canonicalApiPath(originalRequest.url) !== '/api/auth/refresh' &&
            !isAuthEndpoint(originalRequest.url)
        ) {
            if (originalRequest._retry) throw expireRequestSession(originalRequest);
            return handle401(originalRequest);
        }

        if (error.response) {
            const overloaded = originalRequest && observeOverloadCooldown(originalRequest, error.response);
            if (overloaded) throw overloaded;
            if (originalRequest) observeReadRateCooldown(originalRequest, error.response);
            const msg = error.response.data?.message || getStatusMessage(error.response.status);
            const err: ApiFailure = new Error(msg);
            // 구조화된 에러 데이터(예: 정지 status/until/reason)를 손실 없이 동행
            // 호출측에서 err.data로 접근 가능 (e.g. err.data?.reason)
            err.data = error.response.data?.data;
            err.status = error.response.status;
            if (err.status === 429 || err.status === 503) err.retryAfterSeconds = retryAfterSeconds(error.response);
            throw err;
        }

        // 명시적인 오프라인 상태만 연결 끊김으로 안내해요.
        if (['ECONNABORTED', 'ETIMEDOUT'].includes(error.code ?? '')) {
            // 30초(timeout) 초과. 서버는 살아 있는데 느린 것이므로 회선 얘기를 꺼내면 안 된다.
            throw transportFailure('응답이 너무 늦어요. 잠시 후 다시 시도해주세요.', error);
        }
        if (globalThis.navigator?.onLine === false) {
            throw transportFailure('인터넷 연결이 끊겼어요.', error);
        }
        // 서버 다운 · 연결 거부 · DNS · CORS — 원인이 어디든 "연결이 안 됐다"는 사실은 참이다.
        // 범인을 지목하지 않으면서 다음 행동은 알려주는 문장.
        throw transportFailure('서버에 연결할 수 없어요. 잠시 후 다시 시도해주세요.', error);
    }
);

// async 인터셉터가 실행되기 전(같은 tick의 계정 전환 포함)에 호출 세대를 고정한다.
const scopedConfig = (config: AxiosRequestConfig = {}) => ({
    ...config, _sessionEpoch: config._sessionEpoch ?? currentSession().epoch,
});

// 응답 인터셉터가 HTTP 응답을 본문·파일·빈 응답으로 변환해요. 호출하는 서비스에서 결과 타입을 정해요.
const read = (method: 'get' | 'delete' | 'head' | 'options') =>
    <T = unknown>(url: string, config?: AxiosRequestConfig) => instance[method]<T, T>(url, scopedConfig(config));
const write = (method: 'post' | 'put' | 'patch') =>
    <T = unknown>(url: string, data?: unknown, config?: AxiosRequestConfig) =>
        instance[method]<T, T>(url, data, scopedConfig(config));
const request = <T = unknown>(config: AxiosRequestConfig) => instance<T, T>(scopedConfig(config));
const methods = {
    request, get: read('get'), delete: read('delete'), head: read('head'), options: read('options'),
    post: write('post'), put: write('put'), patch: write('patch'),
};
type Api = typeof request & typeof methods & Omit<typeof instance, keyof typeof methods>;
const api: Api = Object.assign(<T = unknown>(config: AxiosRequestConfig) => request<T>(config), instance, methods);
export default api;
