import { defineConfig, loadEnv, normalizePath } from 'vite';
import react, { reactCompilerPreset } from '@vitejs/plugin-react';
import babel from '@rolldown/plugin-babel';
import { codeSplitting } from './vite.rolldown.config.js';
import process from 'node:process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { bundleNotices } from './scripts/bundle-notices.mjs';
import { siteOrigins } from './scripts/site-origins.mjs';
import { legacyCoverPreview } from './scripts/legacy-cover-preview.mjs';
import { migratedSourcePreview } from './scripts/migrated-source-preview.mjs';
import { liquidGlassPreview, sharedGlassStyles } from './scripts/liquid-glass-preview.mjs';
import { RETIRED_DETAIL_PATH } from './src/utils/publicAddress.js';

const revisionOf = (...paths) => {
    const hash = createHash('sha256');
    for (const path of paths) hash.update(readFileSync(new URL(path, import.meta.url)));
    return hash.digest('hex').slice(0, 12);
};
const messengerCoverRevision = revisionOf('./public/images/messenger-cover-light.png');
const messengerDarkRevision = revisionOf('./public/images/messenger-cover-dark.png', './public/icons/RESERVE_logo_dark.png');

export default defineConfig(async ({ command, mode, isPreview }) => {
const env = loadEnv(mode, process.cwd(), 'VITE_');
const glassPreview = command === 'serve' && !isPreview;
const generatedCovers = new URL('../backend/build/legacy-store-covers/', import.meta.url);
const explicitCovers = process.env.RESERVE_LEGACY_COVER_DIR;
const coverDirectory = explicitCovers || (existsSync(new URL('manifest.json', generatedCovers)) && fileURLToPath(generatedCovers));
const legacyCovers = legacyCoverPreview(command === 'serve' ? coverDirectory : null);
return {
    define: {
        'import.meta.env.VITE_MESSENGER_COVER_REVISION': JSON.stringify(messengerCoverRevision),
        'import.meta.env.VITE_MESSENGER_DARK_REVISION': JSON.stringify(messengerDarkRevision),
        'import.meta.env.VITE_RESERVE_LEGACY_COVERS': JSON.stringify(legacyCovers.sources),
        'import.meta.env.VITE_RESERVE_GLASS_PREVIEW': JSON.stringify(glassPreview),
        ...(explicitCovers && legacyCovers.plugin && { 'import.meta.env.VITE_API_BASE_URL': JSON.stringify('') }),
    },
    plugins: [
        react(),
        babel({ presets: [reactCompilerPreset({ compilationMode: 'annotation' })] }),
        ...(glassPreview ? [liquidGlassPreview(), migratedSourcePreview(), ...(await import('@tailwindcss/vite')).default()] : []),
        legacyCovers.plugin,
        { ...sharedGlassStyles(), apply: 'build' },
        {
            name: 'reserve-glass-preview-exclusion',
            apply: 'build',
            enforce: 'pre',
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
            name: 'reserve-local-app-origin',
            configureServer(server) {
                server.middlewares.use((request, response, next) => {
                    const url = request.url ?? '/';
                    const path = url.split('?')[0];
                    if (request.headers.host !== '127.0.0.1:5173' || !['GET', 'HEAD'].includes(request.method)
                        || !request.headers.accept?.includes('text/html') || !url.startsWith('/')
                        || /^\/(?:api|oauth2|login\/oauth2)(?:\/|$)/.test(path)) return next();
                    // 로컬 OAuth 복귀와 브라우저 쿠키를 같은 호스트에 둔다.
                    response.writeHead(307, { Location: 'http://localhost:5173' + url, 'Cache-Control': 'no-store' });
                    response.end();
                });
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
        {
            name: 'reserve-directory-retry',
            apply: 'build',
            transformIndexHtml: {
                order: 'post',
                handler(_, { bundle }) {
                    // 재시도 주소는 이 문서와 함께 배포한 화면 모듈에서만 가져와요.
                    return Object.values(bundle ?? {}).filter(entry => entry.type === 'chunk' && entry.isDynamicEntry
                        && ['PublicProfile', 'MyStores'].includes(entry.name)).map(entry => ({
                        tag: 'meta', attrs: { name: 'reserve-page-' + entry.name, content: '/' + entry.fileName },
                    }));
                },
            },
        },
        siteOrigins({ appOrigin: process.env.VITE_APP_ORIGIN || env.VITE_APP_ORIGIN }),
    ],

    build: {
        chunkSizeWarningLimit: 600,
        rolldownOptions: { output: { codeSplitting } },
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
        include: ['src/**/*.{test,spec}.{js,jsx,ts,tsx}'],
        environment: 'jsdom',
        setupFiles: './src/test/setup.js',
        clearMocks: true,
        coverage: {
            provider: 'v8',
            include: ['src/**/*.{js,jsx,ts,tsx}'],
            exclude: ['src/**/*.{test,spec}.{js,jsx,ts,tsx}', 'src/test/**'],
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
