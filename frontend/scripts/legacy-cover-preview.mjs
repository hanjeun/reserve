import { createReadStream, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const LOCAL_SOURCE = /^https:\/\/cdn\.reserve\.it\.kr\/local\/users\/\d+\/stores\/\d+\/thumbnails\/[a-f0-9-]{36}\.(?:png|jpe?g)$/;
const ASSET_ID = /^[a-f0-9]{24}$/;
const PREFIX = '/__reserve-cover-preview/';
const MIME = { png: 'image/png', jpg: 'image/jpeg' };

export function legacyCoverPreview(directory) {
    if (!directory) return { sources: {}, plugin: null };

    const assets = new Map();
    const sources = Object.create(null);
    const manifest = JSON.parse(readFileSync(join(directory, 'manifest.json'), 'utf8'));
    for (const { source, id, original, compact, card } of manifest) {
        if (!LOCAL_SOURCE.test(source) || !ASSET_ID.test(id) || !Object.hasOwn(MIME, original)) {
            throw new Error('Invalid local store cover fixture');
        }
        assets.set(id, { original, compact, card });
        sources[source] = Object.fromEntries(['original', 'compact', 'card'].filter(size => MIME[assets.get(id)[size]])
            .map(size => [size, `${PREFIX}${id}/${size}`]));
    }

    return { sources, plugin: {
        name: 'reserve-local-legacy-covers',
        configureServer(server) {
            server.middlewares.use((request, response, next) => {
                const url = request.url?.split('?')[0];
                if (!url?.startsWith(PREFIX) || !['GET', 'HEAD'].includes(request.method)) return next();
                const [id, size, extra] = url.slice(PREFIX.length).split('/');
                const ext = ['original', 'compact', 'card'].includes(size) && !extra && assets.get(id)?.[size];
                if (!MIME[ext]) { response.writeHead(404).end(); return; }

                const path = join(directory, `${id}.${size}.${ext}`);
                const etag = `"${id}-${size}"`;
                try {
                    const asset = statSync(path);
                    if (!asset.isFile()) { response.writeHead(404).end(); return; }
                    const headers = { 'Cache-Control': 'public, max-age=86400, must-revalidate', ETag: etag };
                    if (request.headers['if-none-match'] === etag) { response.writeHead(304, headers).end(); return; }
                    response.writeHead(200, { ...headers, 'Content-Type': MIME[ext], 'Content-Length': asset.size });
                    if (request.method === 'HEAD') response.end();
                    else createReadStream(path).on('error', () => response.destroy()).pipe(response);
                } catch { response.writeHead(404).end(); }
            });
        },
    } };
}
