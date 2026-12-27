import { defineConfig } from 'vitest/config';

export default defineConfig({
    envDir: false,
    test: {
        environment: 'node',
        include: ['contracts/*.pact.ts'],
        env: { PACT_DO_NOT_TRACK: 'true' },
    },
});
