import { createRequire } from 'node:module';
import { basename } from 'node:path';
import type { StorybookConfig } from '@storybook/react-vite';
import type { Plugin, Rolldown } from 'vite';
import { sharedGlassStyles } from '../scripts/liquid-glass-preview.mjs';

const runtime = /[/\\]storybook[/\\]dist[/\\]preview[/\\]_chunks[/\\]/;
const axeVersion = createRequire(import.meta.url)('axe-core/package.json').version;
const axeFile = 'axe-core-' + axeVersion + '.min.js';

// Storybook이 분리한 런타임 모듈마다 독립된 파일과 초기화 순서를 유지해요.
const previewGroup: Rolldown.CodeSplittingGroup = {
    test: runtime,
    debugName: 'preview',
    includeDependenciesRecursively: false,
    name: id => basename(id, '.js'),
};

const previewBundles: Plugin = {
    name: 'reserve-storybook-preview-bundles',
    apply: 'build',
    config: () => ({
        build: {
            rolldownOptions: {
                external: ['axe-core'],
                experimental: { onDemandWrapping: true, lazyBarrel: true },
                // 재수출만 하는 진입 파일에서 사용하지 않는 의존성이 공통 청크로 묶이지 않게 해요.
                treeshake: { moduleSideEffects: [
                    { test: /[/\\]node_modules[/\\]@rc-component[/\\]util[/\\]es[/\\]index\.js$/, sideEffects: false },
                ] },
                output: {
                    paths: { 'axe-core': './' + axeFile },
                    strictExecutionOrder: true,
                    codeSplitting: { groups: [previewGroup] },
                },
            },
        },
    }),
};

// 브라우저 전용 시연에서는 합쳐지는 모듈의 클라이언트 지시문을 출력 청크 첫 줄에 유지해요.
function clientChunks(): Plugin {
    const clientModules = new Set<string>();
    const directive = /^["']use client["'];/;
    return {
        name: 'reserve-storybook-client-chunks',
        apply: 'build',
        enforce: 'pre',
        transform: {
            filter: { id: /[/\\]node_modules[/\\].*\.m?js$/, code: directive },
            handler(code, id) {
                if (!directive.test(code)) return;
                clientModules.add(id);
                return code.replace(directive, '');
            },
        },
        banner: chunk => chunk.moduleIds.some(id => clientModules.has(id)) ? '"use client";' : '',
    };
}

const config: StorybookConfig = {
    stories: ['../src/components/chat/*.stories.tsx'],
    addons: ['@storybook/addon-a11y'],
    // addon-a11y가 검사를 시작할 때만 같은 출처의 브라우저용 원본을 불러와요.
    staticDirs: [
        { from: '../node_modules/axe-core/axe.min.js', to: '/assets/' + axeFile },
        { from: '../node_modules/axe-core/LICENSE', to: '/assets/axe-core-LICENSE.txt' },
        { from: '../node_modules/axe-core/LICENSE-3RD-PARTY.txt', to: '/assets/axe-core-LICENSE-3RD-PARTY.txt' },
        { from: '../public/fonts/SUITE-LICENSE.txt', to: '/assets/SUITE-LICENSE.txt' },
    ],
    framework: { name: '@storybook/react-vite', options: { builder: { viteConfigPath: '.storybook/vite.config.ts' } } },
    core: { disableTelemetry: true, disableWhatsNewNotifications: true, disableProjectJson: true },
    viteFinal: config => ({
        ...config,
        plugins: [...(config.plugins ?? []), sharedGlassStyles(), previewBundles, clientChunks()],
        envDir: false,
        publicDir: false,
        define: { ...config.define, 'import.meta.env.VITE_RESERVE_GLASS_PREVIEW': 'false' },
    }),
};
export default config;
