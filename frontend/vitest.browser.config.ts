import react from '@vitejs/plugin-react';
import { playwright } from '@vitest/browser-playwright';
import { defineConfig } from 'vitest/config';
import { sharedGlassStyles } from './scripts/liquid-glass-preview.mjs';

export default defineConfig({
    plugins: [react(), sharedGlassStyles()],
    optimizeDeps: {
        include: ['react', 'react-dom/client', 'antd', '@rc-component/util', '@tanstack/react-form', '@tanstack/react-virtual'],
    },
    envDir: false,
    publicDir: false,
    define: { 'import.meta.env.VITE_RESERVE_GLASS_PREVIEW': 'false' },
    test: {
        include: ['src/test/browser/**/*.browser.tsx'],
        fileParallelism: false,
        browser: {
            enabled: true,
            headless: true,
            screenshotFailures: false,
            provider: playwright({
                launchOptions: { args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1'] },
            }),
            instances: [{ browser: 'chromium' }],
        },
    },
});
