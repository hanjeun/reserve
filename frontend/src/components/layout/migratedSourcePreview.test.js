import { describe, expect, it, vi } from 'vitest';
import { resolve } from 'node:path';
import { migratedSourcePreview } from '../../../scripts/migrated-source-preview.mjs';

vi.mock('node:fs', () => ({
    statSync: path => ['src/hooks/draft.ts', 'src/admin/Panel.tsx', 'src/legacy.js', 'src/legacy.ts']
        .map(name => resolve(name)).includes(path) ? { isFile: () => true } : undefined,
}));

function request(url, method = 'GET', stamp = 0) {
    const response = { writeHead: vi.fn(), end: vi.fn() };
    const next = vi.fn();
    const use = vi.fn();
    const getModuleById = id => id === resolve('src/hooks/draft.ts').replaceAll('\\', '/')
        ? { lastHMRTimestamp: stamp } : undefined;
    migratedSourcePreview().configureServer({
        config: { root: resolve('.') }, middlewares: { use }, environments: { client: { moduleGraph: { getModuleById } } },
    });
    use.mock.calls[0][0]({ method, url }, response, next);
    return { ...response, next };
}

describe('migrated source preview', () => {
    it.each([['/src/hooks/draft.js', '/src/hooks/draft.ts'], ['/src/admin/Panel.jsx?t=123', '/src/admin/Panel.tsx']])(
        'forwards existing tabs to one typed module for %s', (url, target) => {
            const { writeHead, end, next } = request(url);
            expect(next).not.toHaveBeenCalled();
            expect(writeHead).toHaveBeenCalledWith(200, expect.objectContaining({ 'Cache-Control': 'no-store' }));
            expect(end.mock.calls[0][0]).toContain(`export * from "${target}"`);
            expect(end.mock.calls[0][0]).toContain('export default source.default');
            expect(request(url, 'HEAD').end).toHaveBeenCalledWith(undefined);
        });

    it.each(['/src/hooks/draft.js', '/src/hooks/draft.js?t=123'])(
        'keeps static and lazy imports on the same hot module for %s', url => {
            const source = request(url, 'GET', 456).end.mock.calls[0][0];
            expect(source).toContain('import * as source from "/src/hooks/draft.ts?t=456"');
            expect(source).toContain('export * from "/src/hooks/draft.ts?t=456"');
            expect(source).not.toContain('draft.ts"');
            expect(source).not.toContain('t=123');
        });

    it.each(['/src/legacy.js', '/src/missing.js', '/src/hooks/draft.jsx', '/src/hooks/draft.js?raw',
        '/src/../src/hooks/draft.js', '/src/%2e%2e/src/hooks/draft.js', '/api/hooks/draft.js'])(
        'leaves unrelated and invalid paths to Vite for %s', url => {
            expect(request(url).next).toHaveBeenCalledOnce();
        });

    it('never handles writes', () => {
        expect(request('/src/hooks/draft.js', 'POST').next).toHaveBeenCalledOnce();
    });
});
