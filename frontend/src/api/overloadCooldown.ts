import { canonicalApiPath } from './apiVersion';
import { assertCurrentSession, currentSession } from './sessionScope';

type Request = { method?: string; url?: string; _sessionEpoch?: number };
type RateResponse = {
    status?: number;
    headers?: { get?: (key: string) => unknown; 'retry-after'?: unknown; 'Retry-After'?: unknown };
    data?: { message?: string; data?: { code?: string; mode?: string } } | null;
};
const entries = new Map<string, { until: number; overload: boolean }>();
const MAX_ENTRIES = 64;
const MAX_READ_DELAY_SECONDS = 24 * 60 * 60;
let epoch = -1;
let signal: AbortSignal | undefined;
const now = () => globalThis.performance?.now?.() ?? Date.now();
const clear = () => entries.clear();

export function retryAfterSeconds(response?: RateResponse) {
    const raw = response?.headers?.get?.('Retry-After') ?? response?.headers?.['retry-after'] ?? response?.headers?.['Retry-After'];
    if (raw == null) return undefined;
    const value = String(raw).trim();
    if (/^\d+$/.test(value)) {
        const seconds = Number(value);
        return Number.isSafeInteger(seconds) ? seconds : undefined;
    }
    if (!/GMT$/.test(value)) return undefined;
    const date = Date.parse(value);
    return Number.isFinite(date) ? Math.max(0, Math.ceil((date - Date.now()) / 1000)) : undefined;
}

class ReadRateLimitedError extends Error {
    readonly isReadRateLimited = true;
    readonly retryAfterSeconds: number;
    readonly status = 429;
    constructor(seconds: number) {
        super('조회 요청이 많아요. ' + seconds + '초 후 다시 시도해주세요.');
        this.name = 'ReadRateLimitedError';
        this.retryAfterSeconds = seconds;
    }
}

export class OverloadRateLimitedError extends Error {
    readonly isOverloadRateLimited = true;
    readonly data = { code: 'SERVICE_ADMISSION_THROTTLED', mode: 'EMERGENCY' } as const;
    readonly retryAfterSeconds: number;
    readonly status = 429;
    constructor(seconds: number, message?: string) {
        super(message || `접속자가 많아 요청이 잠시 제한됐어요. ${seconds}초 후 다시 시도해주세요.`);
        this.name = 'OverloadRateLimitedError';
        this.retryAfterSeconds = seconds;
    }
}

function key(config: Request) {
    const scope = config._sessionEpoch ?? currentSession().epoch;
    assertCurrentSession(scope);
    if (epoch !== scope) {
        signal?.removeEventListener('abort', clear);
        clear();
        epoch = scope;
        signal = currentSession().signal;
        signal.addEventListener('abort', clear, { once: true });
    }
    const path = canonicalApiPath(config.url);
    return path.startsWith('/api/') && path.length <= 1024
        ? `${(config.method || 'get').toUpperCase()} ${path}` : null;
}

/* 대기 시간에는 요청을 새로 예약하거나 재실행하지 않는다. */
export function assertOverloadCooldown(config: Request) {
    const path = key(config);
    if (!path) return;
    const entry = entries.get(path);
    if (!entry) return;
    const remaining = entry.until - now();
    if (remaining <= 0) { entries.delete(path); return; }
    const seconds = Math.ceil(remaining / 1000);
    throw entry.overload ? new OverloadRateLimitedError(seconds) : new ReadRateLimitedError(seconds);
}

export function observeOverloadCooldown(config: Request, response?: RateResponse) {
    const path = key(config);
    if (!path || response?.status !== 429 || response.data?.data?.code !== 'SERVICE_ADMISSION_THROTTLED'
        || response.data.data.mode !== 'EMERGENCY') return null;
    const raw = response.headers?.get?.('Retry-After') ?? response.headers?.['retry-after'] ?? response.headers?.['Retry-After'];
    const seconds = /^\d{1,3}$/.test(String(raw)) ? Math.min(60, Math.max(1, Number(raw))) : 10;
    return new OverloadRateLimitedError(rememberCooldown(path, seconds, true), response.data?.message);
}

export function observeReadRateCooldown(config: Request, response?: RateResponse) {
    const method = (config.method || 'get').toLowerCase();
    const code = response?.data?.data?.code;
    if (response?.status !== 429 || !['get', 'head'].includes(method)
        || (typeof code === 'string' && code.startsWith('SERVICE_ADMISSION_'))) return;
    const seconds = retryAfterSeconds(response);
    if (seconds === undefined || seconds <= 0) return;
    const path = key(config);
    if (path) rememberCooldown(path, Math.min(seconds, MAX_READ_DELAY_SECONDS), false);
}

function rememberCooldown(path: string, seconds: number, overload: boolean) {
    const observed = now();
    for (const [saved, entry] of entries) if (entry.until <= observed) entries.delete(saved);
    const requested = { until: observed + seconds * 1000, overload };
    const previous = entries.get(path);
    // 늦은 이전 응답으로 더 최근의 제한 시간을 줄이지 않는다.
    const entry = previous && previous.until >= requested.until ? previous : requested;
    entries.delete(path);
    if (entries.size >= MAX_ENTRIES) {
        const oldest = entries.keys().next();
        if (!oldest.done) entries.delete(oldest.value);
    }
    entries.set(path, entry);
    return Math.ceil((entry.until - observed) / 1000);
}
