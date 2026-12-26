import { expect, test } from '@playwright/test';
import { collectBrowserDiagnostics } from './fixtures/browser-diagnostics.js';

test('captures browser errors, HTTP responses, transport failures and Chrome issues without raw output', async ({ page, baseURL }) => {
    const origin = new URL(baseURL).origin;
    await page.route('**/__browser_diagnostics__/page', route => route.fulfill({
        contentType: 'text/html',
        headers: { 'Content-Security-Policy-Report-Only': "script-src 'none'" },
        body: "<script>console.warn('fixture warning'); console.error('private example value');"
            + "setTimeout(() => { throw new TypeError('private example value'); }, 0);"
            + "Promise.allSettled([fetch('http-error?private=1'), fetch('transport?private=2')])"
            + ".then(() => document.body.textContent = 'done');</script>",
    }));
    await page.route('**/__browser_diagnostics__/http-error?*', route => route.fulfill({ status: 503, body: 'fixture response' }));
    await page.route('**/__browser_diagnostics__/transport?*', route => route.abort('failed'));

    const diagnostics = await collectBrowserDiagnostics(page, { origin });
    try {
        await page.goto('/__browser_diagnostics__/page');
        await expect(page.getByText('done', { exact: true })).toBeVisible();
        await expect.poll(() => diagnostics.read().map(event => event.kind)).toEqual(expect.arrayContaining([
            'console-warning', 'console-error', 'javascript-exception', 'http-server-error', 'network-error', 'chrome-issue',
        ]));
        expect(diagnostics.read()).toEqual(expect.arrayContaining([
            expect.objectContaining({ kind: 'http-server-error', detail: 'GET 503', path: '/__browser_diagnostics__/http-error' }),
            expect.objectContaining({ kind: 'network-error', path: '/__browser_diagnostics__/transport' }),
            expect.objectContaining({ kind: 'chrome-issue', detail: expect.stringContaining('ContentSecurityPolicyIssue') }),
        ]));
        expect(JSON.stringify(diagnostics.read())).not.toMatch(/private|fixture response/);
    } finally {
        await diagnostics.stop();
    }
});
