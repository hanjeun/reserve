import { retryAfterSeconds } from './overloadCooldown';
import { currentSession } from './sessionScope';

const MAX_EVENT_CHARS = 64 * 1024;
// 서버는 회원·공개 IP별로 4개를 허용하고 15초마다 연결 상태를 확인한다.
const MAX_PENDING_CLOSES = 4;
const CLOSE_GRACE_MS = 30_000;
const recentCloses = new WeakMap<AbortSignal, { member: number[]; public: number[] }>();

type UpdateStream = EventTarget & {
    close(): void;
    onerror?: (failure?: { status: number; retryAfter: number }) => void;
};

async function readEvents(body: ReadableStream<Uint8Array>, signal: AbortSignal, dispatch: (name: string, data: string) => void) {
    const reader = body.getReader();
    const cancel = () => { void reader.cancel().catch(() => {}); };
    signal.addEventListener('abort', cancel, { once: true });
    const decoder = new TextDecoder();
    let remaining = '', name = '', size = 0;
    let data: string[] = [];
    try {
        while (!signal.aborted) {
            const { value, done } = await reader.read();
            if (done) return;
            const text = remaining + decoder.decode(value, { stream: true });
            let offset = 0;
            for (const match of text.matchAll(/\r\n|[\n\r]/g)) {
                const end = match.index + match[0].length;
                if (match[0] === '\r' && end === text.length) break;
                const line = text.slice(offset, match.index);
                offset = end;
                size += line.length;
                if (size > MAX_EVENT_CHARS) throw new Error('Update event too large');
                if (!line) {
                    if (name && data.length) dispatch(name, data.join('\n'));
                    name = ''; size = 0; data = [];
                } else if (line.startsWith('event:')) {
                    name = line.slice(6).replace(/^ /, '');
                } else if (line.startsWith('data:')) {
                    data.push(line.slice(5).replace(/^ /, ''));
                }
            }
            remaining = text.slice(offset);
            if (size + remaining.length > MAX_EVENT_CHARS) throw new Error('Update event too large');
        }
    } finally {
        signal.removeEventListener('abort', cancel);
        cancel();
        reader.releaseLock();
    }
}

// 상태 코드와 Retry-After를 읽으면서 페이지를 떠날 때 같은 요청을 중단한다.
export function openEntityUpdateStream(url: string, { withCredentials }: { withCredentials: boolean }): UpdateStream {
    const controller = new AbortController();
    const session = currentSession().signal;
    const signal = AbortSignal.any([session, controller.signal]);
    let history = recentCloses.get(session);
    if (!history) {
        history = { member: [], public: [] };
        recentCloses.set(session, history);
    }
    const closes = withCredentials ? history.member : history.public;
    const rememberClose = () => {
        if (closes.length === MAX_PENDING_CLOSES) closes.shift();
        closes.push(performance.now());
    };
    const stream: UpdateStream = Object.assign(new EventTarget(), { close: () => controller.abort() });
    const open = async () => {
        const response = await fetch(url, {
            signal, credentials: withCredentials ? 'include' : 'omit', cache: 'no-store',
            headers: { Accept: 'text/event-stream' },
        });
        const mime = response.headers.get('Content-Type')?.split(';', 1)[0].trim().toLowerCase();
        if (signal.aborted || !response.ok || mime !== 'text/event-stream' || !response.body) {
            void response.body?.cancel().catch(() => {});
            return { status: response.status, retryAfter: (retryAfterSeconds(response) ?? 0) * 1000 };
        }
        await readEvents(response.body, signal, (name, data) => {
            if (!signal.aborted) stream.dispatchEvent(new MessageEvent(name, { data }));
        });
    };
    const start = async () => {
        if (signal.aborted) return;
        // 탭 전환으로 직접 끊은 연결만 기다린다. 서버 거절과 재시도는 기존 연결 관리자가 처리한다.
        const remaining = closes.length === MAX_PENDING_CLOSES ? closes[0] + CLOSE_GRACE_MS - performance.now() : 0;
        if (remaining > 0) {
            const timer = setTimeout(start, Math.ceil(remaining));
            signal.addEventListener('abort', () => clearTimeout(timer), { once: true });
            return;
        }
        signal.addEventListener('abort', rememberClose, { once: true });
        const failure = await open().catch(() => undefined);
        signal.removeEventListener('abort', rememberClose);
        if (!signal.aborted) stream.onerror?.(failure);
    };
    // StrictMode의 첫 정리에서 취소된 요청은 연결을 열지 않는다.
    queueMicrotask(start);
    return stream;
}
