import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

// Storybook의 정적 파일 복사 단계도 앱의 public 디렉터리를 제외해야 해요.
export default defineConfig({
    publicDir: false,
    envDir: false,
    resolve: {
        alias: { '/fonts/SUITE-Variable.woff2': fileURLToPath(new URL('../public/fonts/SUITE-Variable.woff2', import.meta.url)) },
    },
});
