import api from './axios';
import { currentSession } from './sessionScope';

const MAX_LINE = 96 * 1024;
const phases = new Set(['search_stores', 'search_available_stores', 'search_public_posts', 'get_store_details',
    'get_store_availability', 'list_my_reservations', 'list_my_waiting', 'list_my_favorite_stores', 'search_help']);
const interrupted = () => Object.assign(new Error('답변 연결이 끊겼어요.'), { isResponseUnconfirmed: true });

async function* frames(reader, signal) {
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let pending = '';
    while (true) {
        const { done, value } = await reader.read();
        signal.throwIfAborted();
        pending += done ? decoder.decode() : decoder.decode(value, { stream: true });
        const lines = pending.split('\n');
        pending = done ? '' : lines.pop();
        for (const line of lines) {
            if (line.length > MAX_LINE) throw interrupted();
            if (line.trim()) yield JSON.parse(line);
        }
        if (pending.length > MAX_LINE) throw interrupted();
        if (done) return;
    }
}

export async function streamLocalAiTurn(payload, { signal, onPhase, onDelta }) {
    const scoped = AbortSignal.any([currentSession().signal, signal]);
    const stream = await api.post('/api/ai/turns/stream', payload, {
        adapter: 'fetch', responseType: 'stream', signal: scoped, headers: { Accept: 'application/x-ndjson, application/json;q=0.9' },
        maxContentLength: 512 * 1024, timeout: 45000,
    });
    if (!stream?.getReader) throw interrupted();
    const reader = stream.getReader();
    const cancel = () => { void reader.cancel().catch(() => {}); };
    scoped.addEventListener('abort', cancel, { once: true });
    try {
        scoped.throwIfAborted();
        for await (const event of frames(reader, scoped)) {
            scoped.throwIfAborted();
            switch (event?.type) {
                case 'phase':
                    if (!phases.has(event.phase)) throw interrupted();
                    onPhase(event.phase);
                    break;
                case 'delta':
                    if (typeof event.text !== 'string') throw interrupted();
                    if (event.text) onDelta(event.text);
                    break;
                case 'done':
                    if (typeof event.result?.message !== 'string') throw interrupted();
                    return event.result;
                case 'error': {
                    if (!Number.isInteger(event.status) || event.status < 400 || event.status > 599) throw interrupted();
                    const detail = typeof event.code === 'string' && typeof event.message === 'string';
                    throw Object.assign(new Error(detail ? event.message : '답변을 완료하지 못했어요.'), {
                        status: event.status, ...(detail && { data: { code: event.code,
                            ...(Number.isSafeInteger(event.retryAfterSeconds) && event.retryAfterSeconds > 0 && { retryAfterSeconds: event.retryAfterSeconds }) } }),
                    });
                }
                default:
                    throw interrupted();
            }
        }
        throw interrupted();
    } catch (error) {
        scoped.throwIfAborted();
        if (error.status || error.isResponseUnconfirmed) throw error;
        throw interrupted();
    } finally {
        scoped.removeEventListener('abort', cancel);
        cancel();
        reader.releaseLock();
    }
}
