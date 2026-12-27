import api from './axios';
import { currentSession } from './sessionScope';
import { isAiRecord, readAiResult } from './localAiResponse';

const MAX_LINE = 96 * 1024;
const phases: ReadonlySet<string> = new Set(['search_stores', 'search_available_stores', 'search_public_posts', 'get_store_details',
    'get_store_availability', 'list_my_reservations', 'list_my_waiting', 'list_my_favorite_stores', 'search_help',
    'read_device_settings', 'prepare_preference_change', 'get_my_unread', 'choose_reply_conversation']);
const interrupted = () => Object.assign(new Error('답변 연결이 끊겼어요.'), { isResponseUnconfirmed: true });

type AiTurnRequest = {
    requestId: string;
    question: string;
    shareWithAi: boolean;
    localOnly?: boolean;
    reasoningEffort?: 'low' | 'medium' | 'high';
    previous?: { question: string; answer: string; availabilityLookup?: boolean };
    supportOfferId?: string;
    resumeText?: string;
    currentStorePublicId?: string;
    searchContext?: { storePublicId?: string; keyword?: string; region?: string; date?: string; guests?: number; fromTime?: string; untilTime?: string };
};

type AiStreamCallbacks = {
    signal: AbortSignal;
    onPhase: (name: string) => void;
    onDelta: (text: string) => void;
};

async function* frames(reader: ReadableStreamDefaultReader<unknown>, signal: AbortSignal): AsyncGenerator<unknown> {
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let pending = '';
    while (true) {
        const { done, value } = await reader.read();
        signal.throwIfAborted();
        if (done) pending += decoder.decode();
        else {
            if (!(value instanceof Uint8Array)) throw interrupted();
            pending += decoder.decode(value, { stream: true });
        }
        const lines = pending.split('\n');
        pending = done ? '' : (lines.pop() ?? '');
        for (const line of lines) {
            if (line.length > MAX_LINE) throw interrupted();
            if (line.trim()) {
                const event: unknown = JSON.parse(line);
                yield event;
            }
        }
        if (pending.length > MAX_LINE) throw interrupted();
        if (done) return;
    }
}

export async function streamLocalAiTurn(payload: AiTurnRequest, { signal, onPhase, onDelta }: AiStreamCallbacks) {
    const scoped = AbortSignal.any([currentSession().signal, signal]);
    const { localOnly, ...turn } = payload;
    let path = '/api/ai/turns/stream';
    if (localOnly) {
        if (!import.meta.env.DEV) throw new Error('로컬 모델을 사용할 수 없어요.');
        path = '/api/ai/turns/local/stream';
    }
    const stream = await api.post<unknown>(path, { ...turn, supportsChatPreferences: true }, {
        adapter: 'fetch', responseType: 'stream', signal: scoped, headers: { Accept: 'application/x-ndjson, application/json;q=0.9' },
        maxContentLength: 512 * 1024, timeout: 45000,
    });
    if (!(stream instanceof ReadableStream)) throw interrupted();
    const reader: ReadableStreamDefaultReader<unknown> = stream.getReader();
    const cancel = () => { void reader.cancel().catch(() => {}); };
    scoped.addEventListener('abort', cancel, { once: true });
    try {
        scoped.throwIfAborted();
        for await (const event of frames(reader, scoped)) {
            scoped.throwIfAborted();
            if (!isAiRecord(event)) throw interrupted();
            switch (event.type) {
                case 'phase':
                    if (typeof event.phase !== 'string' || !phases.has(event.phase)) throw interrupted();
                    onPhase(event.phase);
                    break;
                case 'delta':
                    if (typeof event.text !== 'string') throw interrupted();
                    if (event.text) onDelta(event.text);
                    break;
                case 'done': {
                    const result = readAiResult(event.result);
                    if (!result) throw interrupted();
                    return result;
                }
                case 'error': {
                    const { status, message, code, retryAfterSeconds } = event;
                    if (typeof status !== 'number' || !Number.isInteger(status) || status < 400 || status > 599) throw interrupted();
                    if (typeof message !== 'string' || typeof code !== 'string')
                        throw Object.assign(new Error('답변을 완료하지 못했어요.'), { status });
                    throw Object.assign(new Error(message), { status, data: { code,
                        ...(typeof retryAfterSeconds === 'number' && Number.isSafeInteger(retryAfterSeconds)
                            && retryAfterSeconds > 0 && { retryAfterSeconds }) } });
                }
                default:
                    throw interrupted();
            }
        }
        throw interrupted();
    } catch (error) {
        scoped.throwIfAborted();
        if (isAiRecord(error) && (error.status || error.isResponseUnconfirmed)) throw error;
        throw interrupted();
    } finally {
        scoped.removeEventListener('abort', cancel);
        cancel();
        reader.releaseLock();
    }
}
