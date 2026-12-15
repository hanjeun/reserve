import { defineConfig, loadEnv, normalizePath } from 'vite';
import react from '@vitejs/plugin-react';
import process from 'node:process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { bundleNotices } from './scripts/bundle-notices.mjs';
import { siteOrigins } from './scripts/site-origins.mjs';
import { RETIRED_DETAIL_PATH } from './src/utils/publicAddress.js';

const revisionOf = (...paths) => {
    const hash = createHash('sha256');
    for (const path of paths) hash.update(readFileSync(new URL(path, import.meta.url)));
    return hash.digest('hex').slice(0, 12);
};
const messengerCoverRevision = revisionOf('./public/og-image.png');
const messengerDarkRevision = revisionOf('./public/images/messenger-cover-dark.png', './public/icons/RESERVE_logo_dark.png');

export default defineConfig(({ mode }) => {
const env = loadEnv(mode, process.cwd(), 'VITE_');
return {
    define: {
        'import.meta.env.VITE_MESSENGER_COVER_REVISION': JSON.stringify(messengerCoverRevision),
        'import.meta.env.VITE_MESSENGER_DARK_REVISION': JSON.stringify(messengerDarkRevision),
    },
    plugins: [
        react(),
        {
            name: 'reserve-glass-preview-exclusion',
            apply: 'build',
            generateBundle: {
                order: 'post',
                handler(_options, bundle) {
                    let hasSurface = false;
                    let hasSelect = false;
                    const included = Object.values(bundle).some(file => {
                        if (file.type === 'chunk') {
                            return file.moduleIds.some(id => /\/(?:vendor\/liquid-glass\/|LiquidGlassSurface\.jsx$|sharedGlassControls\.jsx$|myPageGlass(?:Controls|Surfaces)\.jsx$|node_modules\/@ui-sdk\/)/.test(normalizePath(id)));
                        }
                        if (!file.fileName.endsWith('.css')) return false;
                        const css = typeof file.source === 'string' ? file.source : new TextDecoder().decode(file.source);
                        hasSurface ||= css.includes('--reserve-glass-paper') && css.includes('.reserve-glass-choice-lens');
                        hasSelect ||= css.includes('--reserve-glass-menu-radius') && css.includes('reserve-glass-select-in');
                        return css.includes('.reserve-liquid-glass') || css.includes('.reserve-glass-beta-')
                            || css.includes('[data-glass-popup]') || css.includes('reserve-glass-theme');
                    });
                    if (included) this.error('Liquid Glass preview assets cannot be included in a release build.');
                    if (!hasSurface || !hasSelect) this.error('Shared Liquid Glass styles are missing from the release build.');
                },
            },
        },
        {
            name: 'reserve-retired-public-details',
            configureServer(server) {
                server.middlewares.use(async (request, response, next) => {
                    const path = request.url?.split('?')[0] ?? '';
                    if (!RETIRED_DETAIL_PATH.test(path) || !['GET', 'HEAD'].includes(request.method)) return next();
                    try {
                        const html = await server.transformIndexHtml(path, readFileSync(new URL('./index.html', import.meta.url), 'utf8'));
                        response.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8', 'X-Robots-Tag': 'noindex, nofollow' });
                        response.end(request.method === 'HEAD' ? undefined : html);
                    } catch (error) {
                        next(error);
                    }
                });
            },
        },
        bundleNotices(),
        siteOrigins({ appOrigin: process.env.VITE_APP_ORIGIN || env.VITE_APP_ORIGIN }),
    ],

    build: {
        chunkSizeWarningLimit: 600,
        rollupOptions: {
            output: {
                onlyExplicitManualChunks: true,
                // 앱 공통 라이브러리만 고정 청크로 묶고 화면 전용 코드는 지연 로드한다.

                manualChunks(id) {
                    const module = id.replaceAll('\\', '/');
                    // Replay는 기본 오류 수집 SDK와 분리해 첫 화면 뒤에 로드한다.
                    if (/\/node_modules\/@sentry\/(?!replay\/)/.test(module)
                        || /\/node_modules\/web-vitals\//.test(module)) return 'vendor-sentry';
                    // 첫 화면에서 함께 쓰는 런타임은 한 청크로 압축해 중복 압축·요청 비용을 줄여요.
                    if (module.includes('commonjsHelpers.js')
                        || /\/node_modules\/(react|react-dom|react-router|react-router-dom|scheduler|axios|@tanstack\/react-query|@tanstack\/query-core|zustand)\//.test(module)) return 'vendor-runtime';
                },
            },
        },
    },

    server: {
        host: '127.0.0.1',

        proxy: {
            '/api': {
                target: 'http://localhost:8080',
                changeOrigin: true,
            },
            '/oauth2/authorization': { target: 'http://localhost:8080', changeOrigin: false },
            '/login/oauth2/code': { target: 'http://localhost:8080', changeOrigin: false },
        }
    },

    test: {
        include: ['src/**/*.{test,spec}.{js,jsx}'],
        environment: 'jsdom',
        setupFiles: './src/test/setup.js',
        clearMocks: true,
        coverage: {
            provider: 'v8',
            include: ['src/**/*.{js,jsx}'],
            exclude: ['src/**/*.{test,spec}.{js,jsx}', 'src/test/**'],
            reporter: [['lcovonly', { projectRoot: '..' }], 'text-summary'],
        },
        css: true,
        // 테스트 초기화 비용을 줄이기 위해 로컬은 한 워커, Linux CI는 두 워커를 사용한다.

        pool: 'forks',
        maxWorkers: process.env.CI ? 2 : 1,
        fileParallelism: Boolean(process.env.CI),
    },
};
});
