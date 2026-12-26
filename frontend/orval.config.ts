import { defineConfig } from 'orval';

export default defineConfig({
    watch: {
        input: './contracts/reservation-watch.yaml',
        output: {
            target: './src/api/reservationWatch.gen.ts',
            client: 'axios',
            mode: 'single',
            override: {
                mutator: { path: './src/api/watchRequest.ts', name: 'readWatch' },
                header: false,
            },
        },
    },
    mail: {
        input: './contracts/admin-mail.yaml',
        output: {
            target: './src/api/adminMail.gen.ts',
            client: 'zod',
            mode: 'single',
            override: {
                header: false,
                zod: {
                    variant: 'mini',
                    version: 4,
                    generateReusableSchemas: true,
                    generate: { query: false, param: false, response: true },
                },
            },
        },
    },
});
