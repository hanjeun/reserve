import { describe, expect, it, vi } from 'vitest';

const sentry = vi.hoisted(() => ({
    init: vi.fn(),
    browserTracingIntegration: vi.fn(() => ({ name: 'BrowserTracing' })),
    browserSessionIntegration: vi.fn(() => ({ name: 'BrowserSession' })),
}));
vi.mock('@sentry/react', () => sentry);
const boot = vi.hoisted(() => ({ preload: vi.fn(), render: vi.fn() }));
vi.mock('react-dom/client', () => ({ createRoot: () => ({ render: boot.render }) }));
vi.mock('./components/layout/publicPageLoader', () => ({ preloadInitialPage: boot.preload }));
vi.mock('./App.jsx', () => ({ default: () => null }));
vi.mock('./index.css', () => ({}));
vi.mock('./hooks/useTheme', () => ({ initTheme: vi.fn() }));
vi.mock('./utils/chunkReload', () => ({ installChunkReloadHandler: vi.fn() }));
vi.mock('./utils/sessionReplay', () => ({ scheduleSessionReplay: () => vi.fn() }));

describe('Sentry 11 production collection boundary', () => {
    it('keeps SDK defaults from enabling personal, body or model data collection', async () => {
        vi.stubEnv('PROD', true);
        vi.stubEnv('VITE_SENTRY_DSN', 'https://public@example.invalid/1');
        try {
            await import('./main.jsx');
            expect(boot.preload).toHaveBeenCalledExactlyOnceWith(window.location.pathname);
            expect(boot.preload).toHaveBeenCalledBefore(boot.render);
            const options = sentry.init.mock.calls[0][0];
            expect(options.enabled).toBe(true);
            expect(options.transport).toEqual(expect.any(Function));
            expect(options.beforeSend({ extra: { entX: 'private' } })).toBeNull();
            expect(options.dataCollection).toEqual({
                userInfo: false,
                cookies: false,
                httpHeaders: false,
                httpBodies: [],
                urlQueryParams: false,
                genAI: { inputs: false, outputs: false },
                databaseQueryData: false,
                queues: false,
                graphQL: { document: false, variables: false },
            });
            expect(options).not.toHaveProperty('sendDefaultPii');
            const propagates = url => options.tracePropagationTargets.some(pattern => pattern.test(url));
            for (const url of ['/api', '/api/v1/stores', 'https://reserve.it.kr/api/chat', 'https://app.reserve.it.kr/api/updates/events']) {
                expect(propagates(url)).toBe(true);
            }
            for (const url of ['/apiary', '//external.invalid/api/', 'https://reserve.it.kr/api-key',
                'https://reserve.it.kr.external.invalid/api/', 'https://app.reserve.it.kr@external.invalid/api/',
                'https://external.invalid/?next=localhost', 'http://app.reserve.it.kr/api/', 'https://cdn.reserve.it.kr/api/']) {
                expect(propagates(url)).toBe(false);
            }
            expect(options).toMatchObject({
                tracesSampleRate: 0.1,
                replaysSessionSampleRate: 0.1,
                replaysOnErrorSampleRate: 1,
                attachStacktrace: false,
                traceLifecycle: 'static',
            });
            expect(sentry.browserTracingIntegration).toHaveBeenCalledWith({
                webVitals: { softNavigations: false, bfcacheNavigations: false },
            });
            expect(sentry.browserSessionIntegration).toHaveBeenCalledWith({ lifecycle: 'route' });
            expect(options.integrations).toContainEqual(expect.objectContaining({
                name: 'ReserveTelemetryPrivacy', processEvent: expect.any(Function),
            }));
            const privateUrl = 'https://reserve.it.kr/store/1#waiting-token=synthetic-secret';
            expect(options.beforeSend({ request: { url: privateUrl } }).request.url).toBe('https://reserve.it.kr/store/1');
            expect(options.beforeSendTransaction({ spans: [{ data: { 'url.fragment': 'synthetic-secret' } }] })
                .spans[0].data['url.fragment']).toBe('[Filtered]');
            expect(options.beforeBreadcrumb({ category: 'navigation', data: { to: privateUrl } })
                .data.to).toBe('https://reserve.it.kr/store/1');
        } finally {
            vi.unstubAllEnvs();
        }
    });
});
