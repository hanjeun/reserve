import api from './axios';
import { isCurrentSession, StaleSessionError } from './sessionScope';

type WatchReadOptions = { signal: AbortSignal; _sessionEpoch: number };

// 생성 코드도 앱과 동일한 세션·응답 인터셉터를 거쳐요.
export async function readWatch<T extends { data: unknown }>(
    request: { url: string; method: string }, options?: WatchReadOptions,
): Promise<T['data']> {
    if (request.method !== 'GET' || request.url !== '/api/ai/reservation-watch'
        || !options || options.signal.aborted || !isCurrentSession(options._sessionEpoch)) throw new StaleSessionError();
    const result = await api.get(request.url, { ...options, headers: { 'API-Version': '1.0' } });
    if (options.signal.aborted || !isCurrentSession(options._sessionEpoch)) throw new StaleSessionError();
    return result as unknown as T['data'];
}
