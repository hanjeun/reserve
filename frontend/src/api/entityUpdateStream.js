import { retryAfterSeconds } from './overloadCooldown';

const MAX_EVENT_CHARS = 64 * 1024;

async function readEvents(body, dispatch) {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let remaining = '', name = '', size = 0, data = [];
    try {
        while (true) {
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
        reader.releaseLock();
    }
}

// 상태 코드와 Retry-After를 읽으면서 페이지를 떠날 때 같은 요청을 중단한다.
export function openEntityUpdateStream(url, { withCredentials }) {
    const controller = new AbortController();
    const { signal } = controller;
    const stream = Object.assign(new EventTarget(), { close: () => controller.abort() });
    const fail = failure => { if (!signal.aborted) stream.onerror?.(failure); };
    const open = async () => {
        const response = await fetch(url, {
            signal, credentials: withCredentials ? 'include' : 'omit', cache: 'no-store',
            headers: { Accept: 'text/event-stream' },
        });
        const mime = response.headers.get('Content-Type')?.split(';', 1)[0].trim().toLowerCase();
        if (!response.ok || mime !== 'text/event-stream' || !response.body) {
            void response.body?.cancel().catch(() => {});
            fail({ status: response.status, retryAfter: (retryAfterSeconds(response) ?? 0) * 1000 });
            return;
        }
        await readEvents(response.body, (name, data) => {
            if (!signal.aborted) stream.dispatchEvent(new MessageEvent(name, { data }));
        });
        fail();
    };
    // StrictMode의 첫 정리에서 취소된 요청은 연결을 열지 않는다.
    queueMicrotask(() => { if (!signal.aborted) void open().catch(() => fail()); });
    return stream;
}
