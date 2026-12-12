import { afterEach, expect, it, vi } from 'vitest';
import { openEntityUpdateStream } from './entityUpdateStream';

afterEach(() => vi.unstubAllGlobals());

it('delivers a fragmented event and cancels the credentialed request', async () => {
    const encoder = new TextEncoder();
    let readSignal, bodyController;
    const chunks = ['event: ready\r', '\ndata: {"epoch":\r\ndata: "server"}\r\n\r\n'];
    const body = new ReadableStream({ start(controller) {
        bodyController = controller;
        chunks.forEach(chunk => controller.enqueue(encoder.encode(chunk)));
    } });
    const request = vi.fn((_url, options) => {
        readSignal = options.signal;
        readSignal.addEventListener('abort', () => bodyController.close(), { once: true });
        return Promise.resolve(new Response(body, { headers: { 'Content-Type': 'text/event-stream' } }));
    });
    vi.stubGlobal('fetch', request);
    const stream = openEntityUpdateStream('/api/updates/events', { withCredentials: true });
    const event = await new Promise(resolve => stream.addEventListener('ready', resolve, { once: true }));
    expect(JSON.parse(event.data)).toEqual({ epoch: 'server' });
    expect(request).toHaveBeenCalledExactlyOnceWith('/api/updates/events', expect.objectContaining({ credentials: 'include' }));
    stream.close();
    expect(readSignal.aborted).toBe(true);
});

it('reports the Retry-After response from the public route without credentials', async () => {
    const request = vi.fn().mockResolvedValue(new Response(null, { status: 429, headers: { 'Retry-After': '42' } }));
    vi.stubGlobal('fetch', request);
    const stream = openEntityUpdateStream('/api/updates/public/events', { withCredentials: false });
    const error = await new Promise(resolve => { stream.onerror = resolve; });
    expect(error).toEqual({ status: 429, retryAfter: 42_000 });
    expect(request).toHaveBeenCalledWith('/api/updates/public/events', expect.objectContaining({ credentials: 'omit' }));
});

it('does not send a request after it is closed in the same turn', async () => {
    const request = vi.fn();
    vi.stubGlobal('fetch', request);
    openEntityUpdateStream('/api/updates/public/events', { withCredentials: false }).close();
    await Promise.resolve();
    expect(request).not.toHaveBeenCalled();
});

it('rejects a non-stream MIME type with a matching prefix', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('event: ready\ndata: {}\n\n', {
        headers: { 'Content-Type': 'text/event-stream-extra' },
    })));
    const stream = openEntityUpdateStream('/api/updates/public/events', { withCredentials: false });
    const ready = vi.fn();
    stream.addEventListener('ready', ready);
    const error = await new Promise(resolve => { stream.onerror = resolve; });
    expect(error).toEqual({ status: 200, retryAfter: 0 });
    expect(ready).not.toHaveBeenCalled();
});
