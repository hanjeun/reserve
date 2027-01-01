import { describe, expect, it } from 'vitest';
import { deflateSync, inflateSync } from 'node:zlib';
import { BrowserClient, defaultStackParser } from '@sentry/react';
import { createTelemetryPrivacy } from '../telemetryPrivacy';

const privateUrl = 'https://reserve.it.kr/store/42?keyword=synthetic-name#waiting-token=synthetic-token';

describe('telemetry URL privacy', () => {
    it.each([
        { request: { url: '/stores?%256Cat%253Dprivate' } },
        { message: 'l%E2%80%8Bat=private' },
        { message: 'ent%25EF%25BC%25B9=private' },
        { message: '\\uff4c\\uff4e\\uff47=private' },
        { message: 'lat\u200bprivate' },
        { message: 'ｓｏｒｔ＝ｄｉｓｔａｎｃｅ' },
        { extra: { point: { entX: 'private' } } },
        { contexts: { geo: { longitude: 'private' } } },
        { message: '12.345, 123.456' },
        { message: '910123.456,1800123.456' },
        { message: 'JUSO_COORD_API_KEY' },
        { message: 'JUSO_ADDRESS_API_KEY' },
        { message: 'EPSG:5179' },
        { request: { url: '/api/v1/address/store-search' } },
        { request: { url: '\\/api\\/v2\\/address\\/search' } },
        { data: { original: JSON.stringify({ sort: 'distance' }) } },
        { data: { payload: { roadAddrPart1: 'synthetic' } } },
        { data: { payload: { admCd: 'synthetic' } } },
        { data: { payload: { ent_y: 'synthetic' } } },
        { data: { payload: { east: 'synthetic' } } },
        { data: { payload: { kilometres: 'synthetic' } } },
        { spans: [{ data: { 'http.url': '/api/address/store-search' } }] },
        { data: { response: { storeLatitude: 'private', currentLng: 'private' } } },
    ])('drops location-bearing events, breadcrumbs and recorded frames %#', event => {
        const privacy = createTelemetryPrivacy(() => '/');
        expect(privacy.beforeSend(event)).toBeNull();
        expect(privacy.beforeBreadcrumb({ data: event })).toBeNull();
        expect(privacy.beforeAddRecordingEvent({ type: 5, data: { payload: event } })).toBeNull();
        expect(privacy.beforeSend({ type: 'replay_event', urls: ['/'] })).toBeNull();
        expect(privacy.beforeSend({ message: 'Payment failed' })).toEqual({ message: 'Payment failed' });
    });

    it('inspects compressed DOM snapshots and rejects damaged recordings', async () => {
        const sent = [];
        const transport = createTelemetryPrivacy(() => '/').guardTransport({
            send: async envelope => { sent.push(envelope); return {}; }, flush: async () => true,
        });
        const recording = text => [{ type: 'replay_recording' }, new Uint8Array([
            ...new TextEncoder().encode('{"segment_id":1}\n'), ...deflateSync(JSON.stringify([{ data: text }])),
        ])];
        const safe = recording({ title: 'RESERVE' });
        await transport.send([{}, [safe]]);
        await transport.send([{}, [[{ type: 'replay_recording' }, new Uint8Array([1, 2])]]]);
        await transport.send([{}, [recording({ attributes: { href: '/stores?lng=private' } })]]);
        await transport.send([{}, [recording({ title: 'l%E2%80%8Bat=private' })]]);
        expect(sent).toEqual([[{}, [safe]]]);
    });

    it.each([
        '/guide/user#reservations', '/stores?domain=FOOD', '/my?tab=reservations', '/login?redirect=%2Fmy-page',
        '/stores?region=서울+강남구', '/waiting?region=경기도%20수원시', '/feed?region=전남+보성군',
        '/login?redirect=%2Fstore%2F12345678-90ab-4123-8123-123456789abc',
    ])(
        'leaves replay usable after a public route %s and discards URL details', path => {
            let page = path;
            const privacy = createTelemetryPrivacy(() => page);
            const navigation = privacy.beforeBreadcrumb({ category: 'navigation', data: { from: page, to: '/payment' } });
            expect(navigation.data.from).not.toMatch(/[?#]/);
            page = '/payment';
            expect(privacy.beforeSend({ type: 'replay_event', urls: [path, page] }).urls).toEqual([path.split(/[?#]/)[0], page]);
        },
    );

    it.each([
        '/login?redirect=%2Fmy%3Ftoken%3Dprivate', '/login?redirect=//other.invalid', '/stores?domain=FOOD&keyword=x',
        '/stores?region=서울+강남구+상세', '/stores?region=서울+예시로123', '/stores?region=미등록+강남구',
        '/stores?region=서울+강남구&token=private', '/payment?region=서울+강남구',
        '/login?redirect=/store/private', '/login?redirect=//other.invalid/store/12345678-90ab-4123-8123-123456789abc',
        '/login?redirect=/store/12345678-90ab-4123-8123-123456789abc%3Fcode%3Dprivate',
    ])(
        'does not allow unsafe parameters through public routes %s', path => {
            expect(createTelemetryPrivacy(() => path).beforeSend({ type: 'replay_event' })).toBeNull();
        },
    );

    it.each([false, true])('keeps public page navigation and SVG paths without exposing raw URLs (compressed %s)', async compressed => {
        const page = 'https://app.reserve.it.kr/?region=all';
        const target = '/stores?sort=rating&page=2#reviews';
        const privacy = createTelemetryPrivacy(() => page);
        const sent = [];
        const transport = privacy.guardTransport({ send: async envelope => { sent.push(envelope); return {}; } });
        expect(privacy.beforeBreadcrumb({ category: 'navigation', data: { from: page, to: target } }).data).toEqual({
            from: 'https://app.reserve.it.kr/', to: '/stores',
        });
        const replay = { type: 'replay_event', urls: [page, target], segment_names: ['GET ' + target] };
        expect(privacy.integration.processEvent(replay).urls).toEqual(['https://app.reserve.it.kr/', '/stores']);
        const prefix = '{"segment_id":1}\n';
        const path = 'M' + 12.34 + ' ' + 56.78 + ' L4 5Z';
        const frames = JSON.stringify([
            { type: 4, data: { href: page } },
            { type: 2, data: { node: { tagName: 'path', attributes: { d: path } } } },
            { type: 3, data: { attributes: { href: target, src: '/image?version=synthetic' } } },
        ]);
        const payload = compressed ? new Uint8Array([...new TextEncoder().encode(prefix), ...deflateSync(frames)]) : prefix + frames;
        await transport.send([{}, [[{ type: 'replay_event' }, replay], [{ type: 'replay_recording', length: 1 }, payload]]]);
        expect(sent).toHaveLength(1);
        const [metadata, [header, body]] = sent[0][1];
        expect(JSON.stringify(metadata)).not.toMatch(/[?#]/);
        expect(header.length).toBe(compressed ? body.length : new TextEncoder().encode(body).length);
        const text = compressed ? inflateSync(body.subarray(prefix.length)).toString() : body.slice(prefix.length);
        const data = JSON.parse(text);
        expect(data[0].data.href).toBe('https://app.reserve.it.kr/');
        expect(data[1].data.node.attributes.d).toBe(path);
        expect(data[2].data.attributes).toEqual({ href: '/stores', src: '/image' });
        expect(replay.urls).toEqual([page, target]);
    });

    it('keeps counters and payment identifiers but blocks unlabelled number pairs and location fields', () => {
        const privacy = createTelemetryPrivacy(() => '/');
        const ids = [2 ** 19, 2 ** 20];
        const safe = { extra: { paymentIds: ids, memory: ids.join('/'), ref: 'pay-3lat8-0lon5-8entX3-4entY9-lng7' }, message: ids.join('/') + ' bytes' };
        expect(privacy.beforeSend(safe)).toEqual(safe);
        expect(privacy.beforeSend({ ...safe, other: { grids: ids } })).toBeNull();
        expect(privacy.beforeSend({ ...safe, other: { lng: 'private' } })).toBeNull();
        expect(privacy.beforeSend({ ...safe, other: { d: 'M1 2', point: ids } })).toBeNull();
        expect(privacy.beforeSend({ message: ids.join('/') })).toBeNull();
        expect(privacy.beforeSend({ message: 'ids=' + ids.join('/') })).toBeNull();
        expect(privacy.beforeSend({ message: 'memory=' + ids.join(',') })).toBeNull();
    });

    it('drops only prior address breadcrumbs for unrelated failures, including direct and SDK transport', async () => {
        const privacy = createTelemetryPrivacy(() => '/');
        const sent = [];
        const transport = privacy.guardTransport({
            send: async envelope => { sent.push(envelope); return { statusCode: 200 }; }, flush: async () => true,
        });
        const earlier = { category: 'fetch', data: { url: '/api/v1/address/store-search' } };
        const normal = { category: 'fetch', data: { url: '/api/v1/payments', status_code: 500 } };
        const event = { message: 'payment failure', breadcrumbs: [earlier, normal] };
        expect(privacy.beforeSend(event)).toEqual({ ...event, breadcrumbs: [normal] });
        await transport.send([{}, [[{ type: 'transaction' }, event]]]);
        expect(sent[0][1][0][1].breadcrumbs).toEqual([normal]);
        await transport.send([{}, [[{ type: 'event' }, { request: { url: privateUrl } }]]]);
        expect(sent[1][1][0][1].request.url).toBe('https://reserve.it.kr/store/42');
        await transport.send([{}, [[{ type: 'event' }, { ...event, extra: { entX: 'private' } }]]]);
        expect(sent).toHaveLength(2);
        const client = new BrowserClient({
            dsn: 'https://public@example.invalid/1', stackParser: defaultStackParser, integrations: [privacy.integration],
            sendClientReports: false, transport: () => transport,
        });
        client.init();
        try {
            client.captureEvent(event);
            await client.flush();
            expect(sent).toHaveLength(3);
            expect(JSON.stringify(sent)).not.toContain('address/store-search');
            expect(JSON.stringify(sent)).not.toContain('synthetic-token');
            expect(JSON.stringify(sent[2])).toContain('payment failure');
            expect(JSON.stringify(sent[2])).toContain('/api/v1/payments');
            expect(event.breadcrumbs).toEqual([earlier, normal]);
        } finally {
            await client.close();
        }
    });

    it('checks headers, all items and private Replay sessions before network delivery', async () => {
        let url = '/';
        const privacy = createTelemetryPrivacy(() => url);
        const sent = [];
        const transport = privacy.guardTransport({
            send: async envelope => { sent.push(envelope); return {}; }, flush: async () => true,
        });
        const safe = [{ type: 'event' }, { message: 'Payment failed' }];
        const replay = [{ type: 'replay_recording' }, new Uint8Array([1, 2])];
        await transport.send([{}, [safe]]);
        await transport.send([{ trace: { transaction: '/store?lat=private' } }, [safe]]);
        await transport.send([{}, [safe, [{ type: 'span' }, { data: { entY: 'private' } }]]]);
        await transport.send([{}, [[{ type: 'attachment' }, new Uint8Array([1])]]]);
        url = '/stores?sort=distance';
        await transport.send([{}, [safe]]);
        url = '/';
        await transport.send([{}, [replay]]);
        expect(sent).toEqual([[{}, [safe]]]);
        expect(await transport.flush(100)).toBe(true);
    });

    it('only sends a readable recording with a matching Replay format and public URL history', async () => {
        const sent = [];
        const transport = createTelemetryPrivacy(() => '/').guardTransport({
            send: async envelope => { sent.push(envelope); return {}; }, flush: async () => true,
        });
        const recording = data => [{ type: 'replay_recording' }, data];
        const prefix = '{"segment_id":0}\n';
        const safe = recording(prefix + '[{"type":2}]');
        for (const data of ['unreadable', prefix + '{}', prefix + '[', '{}\n[]', new ArrayBuffer(4),
            new Uint8Array([...new TextEncoder().encode(prefix), ...deflateSync('invalid')])]) {
            await transport.send([{}, [recording(data)]]);
        }
        await transport.send([{}, [safe]]);
        await transport.send([{}, [[{ type: 'replay_event' }, { urls: [privateUrl] }], safe]]);
        await transport.send([{}, [safe]]);
        expect(sent).toEqual([[{}, [safe]]]);
    });

    it.each([false, true])('checks versioned requests inside DOM recordings (compressed %s)', async compressed => {
        let calls = 0;
        const transport = createTelemetryPrivacy(() => '/').guardTransport({
            send: async () => { calls++; return {}; }, flush: async () => true,
        });
        const prefix = '{"segment_id":1}\n';
        const body = JSON.stringify([{ data: { href: '/api/v1/address/store-search' } }]);
        const record = compressed ? new Uint8Array([...new TextEncoder().encode(prefix), ...deflateSync(body)]) : prefix + body;
        await transport.send([{}, [[{ type: 'replay_recording' }, record]]]);
        expect(calls).toBe(0);
    });

    it('removes payment app tokens from deep-link errors and breadcrumbs', () => {
        const privacy = createTelemetryPrivacy(() => 'https://reserve.it.kr/');
        const result = privacy.beforeSend({
            message: 'Failed to launch kb-acp://pay?token=synthetic-card-token#synthetic-fragment',
            breadcrumbs: [{ data: { url: 'supertoss://pay?payToken=synthetic-payment-token' } }],
        });
        expect(result.message).toBe('Failed to launch kb-acp://pay');
        expect(result.breadcrumbs[0].data.url).toBe('supertoss://pay');
        expect(JSON.stringify(result)).not.toContain('synthetic-');
    });

    it('removes query and fragment data from errors, nested spans and breadcrumbs without changing the source', () => {
        const privacy = createTelemetryPrivacy(() => privateUrl);
        const event = {
            request: { url: privateUrl, query_string: 'keyword=synthetic-name' },
            exception: { values: [{ value: `Failed to fetch ${privateUrl}`, stacktrace: { frames: [{ filename: privateUrl }] } }] },
            breadcrumbs: [{ category: 'navigation', data: { from: '/?q=synthetic-name', to: privateUrl } }],
            spans: [{ description: `GET ${privateUrl}`, data: {
                'url.full': privateUrl, 'url.query': 'keyword=synthetic-name', 'url.fragment': 'waiting-token=synthetic-token',
            } }],
        };
        const result = privacy.beforeSend(event);
        expect(result.request.url).toBe('https://reserve.it.kr/store/42');
        expect(result.spans[0].description).toBe('GET https://reserve.it.kr/store/42');
        expect(result.breadcrumbs[0].data.from).toBe('/');
        expect(JSON.stringify(result)).not.toContain('synthetic-');
        expect(event.request.url).toBe(privateUrl);
    });

    it('drops the whole Replay envelope when its raw metadata could contain a private URL', () => {
        let pageUrl = 'https://reserve.it.kr/';
        const privacy = createTelemetryPrivacy(() => pageUrl);
        const replay = { type: 'replay_event', urls: ['https://reserve.it.kr/'] };
        expect(privacy.integration.processEvent(replay)).toEqual(replay);
        pageUrl = privateUrl;
        expect(privacy.integration.processEvent(replay)).toBeNull();
        pageUrl = 'https://reserve.it.kr/';
        expect(privacy.integration.processEvent(replay)).toBeNull();
        expect(privacy.beforeSend({ message: 'Failure' })).toEqual({ message: 'Failure' });
    });

    it('remembers private navigation after the URL was removed before a Replay flush', () => {
        const privacy = createTelemetryPrivacy(() => 'https://reserve.it.kr/');
        expect(privacy.beforeBreadcrumb({ category: 'navigation', data: { from: privateUrl, to: '/' } })
            .data.from).toBe('https://reserve.it.kr/store/42');
        expect(privacy.integration.processEvent({ type: 'replay_event', urls: ['/'] })).toBeNull();
    });

    it('rejects an earlier private replay URL even when the current page is public', () => {
        const privacy = createTelemetryPrivacy(() => 'https://reserve.it.kr/');
        expect(privacy.integration.processEvent({ type: 'replay_event', urls: [privateUrl] })).toBeNull();
    });

    it('scrubs independently recorded Replay network and navigation breadcrumbs', () => {
        const privacy = createTelemetryPrivacy(() => 'https://reserve.it.kr/');
        const network = { type: 5, data: { tag: 'performanceSpan', payload: { description: privateUrl, data: { url: privateUrl } } } };
        expect(JSON.stringify(privacy.beforeAddRecordingEvent(network))).not.toContain('synthetic-');
        privacy.beforeAddRecordingEvent({ type: 5, data: { tag: 'breadcrumb', payload: { category: 'navigation', data: { to: privateUrl } } } });
        expect(privacy.integration.processEvent({ type: 'replay_event', urls: ['/'] })).toBeNull();
    });

    it('enforces privacy through the installed SDK before a transport can receive an envelope', async () => {
        const privacy = createTelemetryPrivacy(() => privateUrl);
        const sent = [];
        const client = new BrowserClient({
            dsn: 'https://public@example.invalid/1',
            stackParser: defaultStackParser,
            integrations: [privacy.integration],
            sendClientReports: false,
            transport: () => privacy.guardTransport({ send: envelope => { sent.push(envelope); return Promise.resolve({ statusCode: 200 }); }, flush: () => Promise.resolve(true) }),
        });
        client.init();
        try {
            client.captureEvent({ message: 'Failure', request: { url: privateUrl } });
            client.captureEvent({ message: 'Blocked', extra: { point: { entX: 'private' } } });
            client.captureEvent({ type: 'replay_event', urls: [privateUrl] });
            await client.flush();
            expect(sent).toHaveLength(1);
            expect(JSON.stringify(sent)).not.toContain('synthetic-');
            expect(JSON.stringify(sent)).not.toContain('replay_event');
        } finally {
            await client.close();
        }
    });
});
