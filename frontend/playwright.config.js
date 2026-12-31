import { defineConfig, devices } from '@playwright/test';
import process from 'node:process';

const serveBuild = process.env.RESERVE_E2E_DIST === 'true';
const usePreview = !process.env.CI && !serveBuild && process.env.RESERVE_E2E_LOCAL_PREVIEW === 'true';

export default defineConfig({
    testDir: './e2e',
    outputDir: './test-results/playwright',
    fullyParallel: false,
    forbidOnly: Boolean(process.env.CI),
    retries: process.env.CI ? 1 : 0,
    failOnFlakyTests: Boolean(process.env.CI),
    workers: process.env.CI ? 2 : 1,
    reporter: process.env.CI ? 'github' : 'list',
    expect: { timeout: 15_000 },
    use: {
        baseURL: usePreview ? 'http://localhost:5173' : 'http://127.0.0.1:4173',
        trace: 'on-first-retry',
        screenshot: 'only-on-failure',
        contextOptions: {
            reducedMotion: 'reduce',
        },
    },
    webServer: usePreview ? undefined : {
        command: serveBuild
            ? 'npm run preview -- --host 127.0.0.1 --port 4173 --strictPort'
            : 'npm run dev -- --host 127.0.0.1 --port 4173',
        url: 'http://127.0.0.1:4173',
        reuseExistingServer: !process.env.CI && !serveBuild,
        timeout: 120_000,
    },
    projects: [
        {
            name: 'chromium',
            use: { ...devices['Desktop Chrome'] },
        },
        {
            name: 'mobile-chromium',
            use: { ...devices['Pixel 7'] },
        },
        ...(process.env.RESERVE_E2E_WEBKIT === 'true' ? [{
            name: 'iphone-webkit',
            testMatch: /(?:qr-login|qr-mobile-viewport|chat-history-actions|page-recovery)\.spec\.js$/,
            use: { ...devices['iPhone 15 Pro'], browserName: 'webkit' },
        }] : []),
    ],
});
