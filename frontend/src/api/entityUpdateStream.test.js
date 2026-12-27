import { afterEach, expect, it, vi } from 'vitest';
import { openEntityUpdateStream } from './entityUpdateStream';
import { advanceSession } from './sessionScope';

afterEach(() => {
    advanceSession();
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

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

it('aborts the request and releases the active reader on account change before unmount', async () => {
    const cancel = vi.fn();
    const body = new ReadableStream({
        start(controller) { controller.enqueue(new TextEncoder().encode('event: ready\ndata: {}\n\n')); },
        cancel,
    });
    const request = vi.fn().mockResolvedValue(new Response(body, { headers: { 'Content-Type': 'text/event-stream' } }));
    vi.stubGlobal('fetch', request);
    const stream = openEntityUpdateStream('/api/updates/events', { withCredentials: true });
    stream.onerror = vi.fn();
    await new Promise(resolve => stream.addEventListener('ready', resolve, { once: true }));
    advanceSession();
    expect(request.mock.calls[0][1].signal.aborted).toBe(true);
    await Promise.resolve();
    expect(cancel).toHaveBeenCalledOnce();
    expect(body.locked).toBe(false);
    expect(stream.onerror).not.toHaveBeenCalled();
});

const connect = () => openEntityUpdateStream('/api/updates/events', { withCredentials: true });
const tick = ms => vi.advanceTimersByTimeAsync(ms);

it('leaves the signed-in 429 retry timer to the connection owner', async () => {
    vi.useFakeTimers();
    const request = vi.fn().mockResolvedValue(new Response(null, { status: 429, headers: { 'Retry-After': '5' } }));
    vi.stubGlobal('fetch', request);
    const stream = connect();
    stream.onerror = vi.fn(() => stream.close());
    await tick(120_000);
    expect(stream.onerror).toHaveBeenCalledExactlyOnceWith({ status: 429, retryAfter: 5_000 });
    expect(request).toHaveBeenCalledOnce();
});

async function closeFourConnections() {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const request = vi.fn(() => Promise.resolve(new Response(new ReadableStream(), {
        headers: { 'Content-Type': 'text/event-stream' },
    })));
    vi.stubGlobal('fetch', request);
    for (let i = 0; i < 4; i++) {
        const stream = connect();
        await tick(0);
        stream.close();
    }
    expect(request).toHaveBeenCalledTimes(4);
    return request;
}

it('paces rapid tab returns without reopening cancelled connections', async () => {
    const request = await closeFourConnections();
    const cancelled = connect();
    await tick(1_000);
    cancelled.close();
    const pending = connect();
    await tick(28_999);
    expect(request).toHaveBeenCalledTimes(4);
    await tick(1);
    expect(request).toHaveBeenCalledTimes(5);
    pending.close();
});

it('isolates delayed opens by credential scope and cancels them on account change', async () => {
    const request = await closeFourConnections();
    connect();
    const guest = openEntityUpdateStream('/api/updates/public/events', { withCredentials: false });
    await tick(0);
    expect(request).toHaveBeenCalledTimes(5);
    expect(request).toHaveBeenLastCalledWith('/api/updates/public/events', expect.objectContaining({ credentials: 'omit' }));
    guest.close();
    advanceSession();
    connect();
    await tick(0);
    expect(request).toHaveBeenCalledTimes(6);
    await tick(30_000);
    expect(request).toHaveBeenCalledTimes(6);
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
