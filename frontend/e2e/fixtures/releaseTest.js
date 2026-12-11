import { test as base } from '@playwright/test';
import process from 'node:process';

export { expect } from '@playwright/test';

export const test = base.extend({
    isolateReleaseNetwork: [async ({ context, baseURL }, use) => {
        if (process.env.RESERVE_E2E_DIST === 'true') {
            const localOrigin = new URL(baseURL).origin;
            await context.route(url => url.origin !== localOrigin, route => route.abort());
        }
        await use();
    }, { auto: true }],
});
