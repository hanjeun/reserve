import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import test from 'node:test';
const run = promisify(execFile);
const docker = (...args) => run('docker', ['--context', 'default', ...args], { timeout: 120_000, maxBuffer: 512 * 1024 });

test('login rate observations cover exactly the legacy and versioned API paths', async () => {
    const rules = JSON.parse(await readFile(new URL('../../infra/aws/app-waf-rules.json', import.meta.url), 'utf8'));
    const rule = rules.find(entry => entry.Name === 'ReserveLoginRate');
    assert.deepEqual(rule.Action, { Count: {} });
    assert.equal(rule.VisibilityConfig.SampledRequestsEnabled, false);
    const rate = rule.Statement.RateBasedStatement;
    assert.equal(rate.AggregateKeyType, 'IP');
    assert.equal(rate.Limit, 120);
    assert.equal(rate.EvaluationWindowSec, 300);
    assert.deepEqual(Object.keys(rate.ScopeDownStatement), ['OrStatement']);
    const matches = rate.ScopeDownStatement.OrStatement.Statements;
    assert.equal(matches.length, 4);
    const paths = matches.map(({ ByteMatchStatement: match }) => {
        assert.deepEqual(match.FieldToMatch, { UriPath: {} });
        assert.equal(match.PositionalConstraint, 'EXACTLY');
        assert.deepEqual(match.TextTransformations, [
            { Priority: 0, Type: 'URL_DECODE' }, { Priority: 1, Type: 'NORMALIZE_PATH' },
        ]);
        return match.SearchString;
    });
    for (const prefix of ['/api/', '/api/v1/']) {
        assert.ok(paths.includes(prefix + 'auth/login'));
        assert.ok(paths.includes(prefix + 'auth/login/'));
        assert.ok(!paths.includes(prefix + 'auth/login/mfa'));
        assert.ok(!paths.includes(prefix + 'auth/login-extra'));
    }
    assert.ok(!paths.includes('/other/api/auth/login'));
});

test('real nginx applies the same CSP size and shared rate limits through both API aliases',
    { skip: process.env.RESERVE_NGINX_ALIAS_TEST !== '1', timeout: 180_000 }, async () => {
    const endpoint = (await docker('context', 'inspect', 'default', '--format', '{{.Endpoints.docker.Host}}')).stdout.trim();
    assert.match(endpoint, /^(?:unix:\/\/\/|npipe:\/\/\/\/\.\/pipe\/)/);
    const source = await readFile(new URL('../../nginx/default.conf', import.meta.url), 'utf8');
    const legacy = source.match(/location = \/api\/csp-reports \{([\s\S]*?)\n {4}\}/)?.[0];
    const versioned = source.match(/location = \/api\/v1\/csp-reports \{[^\n]+\}/)?.[0];
    assert.ok(legacy && versioned);
    const directory = await mkdtemp(join(tmpdir(), 'reserve-nginx-alias-'));
    const config = join(directory, 'nginx.conf');
    const owner = randomUUID(); const name = 'reserve-nginx-alias-' + owner.slice(0, 8);
    const image = 'nginx:alpine'; let imageWasPresent = true;
    await docker('image', 'inspect', image).catch(() => { imageWasPresent = false; });
    let id;
    try {
        const collector = legacy.replace('include /etc/nginx/conf.d/service-env.inc;', 'set $service_url 127.0.0.1:8081;');
        const api = source.match(/location \^~ \/api\/ \{[\s\S]*?\n {4}\}/)?.[0]
            .replaceAll('include /etc/nginx/conf.d/service-env.inc;', 'set $service_url 127.0.0.1:8081;');
        const zones = source.match(/^(?:server_tokens|limit_req_zone \$binary_remote_addr|limit_conn_zone)[^\n]+/gm);
        const html = source.match(/add_header Content-Security-Policy(?:-Report-Only)? "[^\n]+?" always;/g);
        assert.ok(api && zones && html?.length === 4);
        await writeFile(config, 'events {}\nhttp { access_log off; error_log /dev/stderr crit; ' + zones.join('\n')
            + 'limit_req_zone $binary_remote_addr zone=upload_zone:1m rate=12r/m;'
            + 'server { listen 8081; client_max_body_size 8256k; add_header X-Collector-Path $uri always; add_header X-Frame-Options DENY;'
            + 'add_header Strict-Transport-Security upstream; add_header X-Content-Type-Options nosniff; location / { return 204; } }'
            + 'server { listen 8080; location = /ready { return 204; } ' + versioned + collector + api
            + 'location / { ' + html.slice(-2).join('\n') + ' return 200 "ok"; } } }');
        id = (await docker('run', '--detach', '--name', name, '--label', 'kr.it.reserve.test-owner=' + owner,
            '--memory=128m', '--memory-swap=128m', '--pids-limit=64', '--cpus=0.5', '--publish', '127.0.0.1::8080',
            '--mount', 'type=bind,source=' + config + ',target=/etc/nginx/nginx.conf,readonly', image,
            'nginx', '-g', 'daemon off;')).stdout.trim();
        assert.match(id, /^[a-f0-9]{64}$/);
        const port = (await docker('port', id, '8080/tcp')).stdout.trim(); assert.match(port, /^127\.0\.0\.1:\d+$/);
        const base = 'http://' + port;
        for (let attempt = 0; ; attempt++) {
            try { if ((await fetch(base + '/ready')).status === 204) break; } catch {}
            if (attempt > 80) throw new Error('Owned Nginx fixture did not become ready');
            await new Promise(resolve => setTimeout(resolve, 100));
        }
        for (const path of ['/', '/guide/user']) {
            const html = await fetch(base + path);
            assert.equal(html.headers.get('server'), 'nginx');
            assert.match(html.headers.get('content-security-policy'), /frame-ancestors 'none'/);
            assert.match(html.headers.get('content-security-policy-report-only'), /report-uri/);
        }
        const mib = 1024 * 1024;
        for (const [path, size] of [['/api/reviews', 7], ['/api/v1/feed/me/profile', 7],
            ['/api/v1/admin/chat/announcements', 7], ['/api/v1/chat/rooms/1/images', 8]]) {
            const form = new FormData();
            form.append('image', new Blob([new Uint8Array(size * mib)]), 'synthetic.jpg');
            form.append('content', '합성'.repeat(1000));
            const response = await fetch(base + path, { method: 'POST', body: form });
            assert.equal(response.status, 204, path);
            assert.equal(response.headers.get('x-frame-options'), 'DENY');
            assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
            assert.equal(response.headers.get('strict-transport-security'), 'max-age=31536000; includeSubDomains');
        }
        const paths = ['/api/csp-reports', '/api/v1/csp-reports'];
        for (const path of paths) {
            const small = await fetch(base + path, { method: 'POST', body: 'x'.repeat(31 * 1024) });
            assert.equal(small.status, 204); assert.equal(small.headers.get('x-collector-path'), '/api/csp-reports');
            const large = await fetch(base + path, { method: 'POST', body: 'x'.repeat(33 * 1024) });
            assert.equal(large.status, 413);
        }
        const burst = await Promise.all(Array.from({ length: 24 }, (_, i) => fetch(base + paths[i % 2], { method: 'POST', body: '{}' })));
        for (let i = 0; i < 2; i++) assert.ok(burst.some((response, index) => index % 2 === i && response.status === 429));
        console.log('CSP aliases: both 31KiB accepted, both 33KiB rejected, shared burst rejects both aliases');
    } finally {
        if (id) {
            const label = (await docker('inspect', '--format', '{{ index .Config.Labels "kr.it.reserve.test-owner" }}', id)).stdout.trim();
            assert.equal(label, owner); await docker('rm', '--force', '--volumes', id);
        }
        const target = await realpath(directory); const parent = await realpath(tmpdir());
        assert.ok(target.startsWith(parent + sep) && target.startsWith(resolve(parent, 'reserve-nginx-alias-')));
        await rm(target, { recursive: true });
        if (!imageWasPresent) {
            const users = (await docker('ps', '--all', '--quiet', '--filter', 'ancestor=' + image)).stdout.trim();
            if (!users) await docker('image', 'rm', image);
        }
    }
});
