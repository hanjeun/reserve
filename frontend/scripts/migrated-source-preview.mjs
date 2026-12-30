import { statSync } from 'node:fs';
import { join } from 'node:path';

const legacySource = /^\/(src\/(?:[\w-]+\/)*[\w-]+)\.js(x?)(?:\?t=\d+)?$/;

// 열어 둔 탭의 지연 로딩 모듈은 확장자 변경 전 주소를 참조할 수 있다.
export function migratedSourcePreview() {
    return {
        name: 'reserve-migrated-source-preview',
        apply: 'serve',
        configureServer(server) {
            server.middlewares.use((request, response, next) => {
                if (request.method !== 'GET' && request.method !== 'HEAD') return next();
                const match = legacySource.exec(request.url ?? '');
                if (!match) return next();
                const [, stem, x] = match;
                const root = server.config.root;
                const target = `${stem}.ts${x}`;
                if (statSync(join(root, `${stem}.js${x}`), { throwIfNoEntry: false })
                    || !statSync(join(root, target), { throwIfNoEntry: false })?.isFile()) return next();

                // 두 주소에서 같은 모듈 인스턴스를 사용해 훅과 컨텍스트를 공유한다.
                // 예전 JS 주소의 시각은 새 모듈과 달라요. Vite가 현재 import에 붙인 시각을 따라가요.
                const id = join(root, target).replaceAll('\\', '/');
                const modified = server.environments.client.moduleGraph.getModuleById(id)?.lastHMRTimestamp;
                const url = JSON.stringify('/' + target + (modified > 0 ? '?t=' + modified : ''));
                response.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
                response.end(request.method === 'HEAD' ? undefined
                    : `import * as source from ${url}; export * from ${url}; export default source.default;`);
            });
        },
    };
}
