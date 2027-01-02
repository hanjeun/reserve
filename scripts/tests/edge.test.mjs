import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { prepareEdge } from '../prepare-edge.mjs';
import { domainSplitNginx, domainSplitHttpNginx } from '../prepare-domain-split.mjs';

const read = name => readFileSync(new URL('../../' + name, import.meta.url), 'utf8');
const base = read('nginx/default.conf');
const split = domainSplitNginx(base);
const v4 = '192.0.2.0/24', v6 = '2001:db8::/32';
const aws = {
    prefixes: [
        { service: 'CLOUDFRONT_ORIGIN_FACING', ip_prefix: v4 },
        { service: 'CLOUDFRONT', ip_prefix: '198.51.100.0/24' },
    ],
    ipv6_prefixes: [{ service: 'CLOUDFRONT_ORIGIN_FACING', ipv6_prefix: v6 }],
};
const cf = { success: true, result: { ipv4_cidrs: [v4, v4], ipv6_cidrs: [v6] } };

for (const [provider, ranges, header] of [['cloudflare', cf, 'CF-Connecting-IP'], ['cloudfront', aws, 'X-Forwarded-For']]) {
    for (const [source, n] of [[base, 1], [split, 2]]) {
        test(provider + ' 앱 TLS 호스트 ' + n + '개의 원본 피어와 서비스 전용 헤더를 함께 검사해요', () => {
            const conf = prepareEdge(source, provider, ranges);
            assert.match(conf, /geo \$realip_remote_addr \$reserve_edge_peer \{\s+default 0;/);
            assert.match(conf, /map \$http_x_reserve_origin \$reserve_edge_authenticated \{\s+default 0;\s+include \/run\/secrets\/reserve-edge-auth.map;/);
            assert.doesNotMatch(conf, /198\.51\.100\.0/);
            for (const guard of ['set_real_ip_from ' + v4, 'set_real_ip_from ' + v6, 'real_ip_header ' + header,
                'real_ip_recursive off;', 'if ($reserve_edge_peer = 0) { return 403; }',
                'if ($reserve_edge_authenticated = 0) { return 403; }', 'if ($remote_addr = $realip_remote_addr) { return 403; }']) {
                assert.equal(conf.split(guard).length - 1, n, guard);
            }
            const grafana = /server_name grafana\.reserve\.it\.kr;[\s\S]*?\n}/g;
            assert.equal(source.match(grafana).length, 2);
            assert.deepEqual(conf.match(grafana), source.match(grafana));
            const apps = source.replace(grafana, '');
            const guarded = conf.replace(grafana, '');
            const proxies = apps.match(/proxy_set_header X-Real-IP \$remote_addr;/g).length;
            assert.ok(proxies > 0);
            assert.deepEqual(guarded.match(/proxy_set_header X-Forwarded-For .+;/g),
                apps.replaceAll('$proxy_add_x_forwarded_for', '$remote_addr').match(/proxy_set_header X-Forwarded-For .+;/g));
            for (const h of ['X-Reserve-Origin', 'Forwarded', 'CF-Connecting-IP', 'True-Client-IP']) {
                assert.equal(conf.split('proxy_set_header ' + h + ' "";').length - 1, proxies);
            }
            assert.deepEqual(conf.match(/(?:client_max_body_size|proxy_pass|proxy_buffering|proxy_cache|proxy_read_timeout) .+;/g),
                source.match(/(?:client_max_body_size|proxy_pass|proxy_buffering|proxy_cache|proxy_read_timeout) .+;/g));
            assert.throws(() => prepareEdge(conf, provider, ranges), /trust boundary/);
        });
    }
}

test('Lightsail의 CloudFront는 읽기 전용 마운트에서만 검증값을 읽어요', () => {
    const normal = prepareEdge(split, 'cloudfront', aws);
    assert.equal(prepareEdge(split, 'cloudfront', aws, 'lightsail'),
        normal.replace('/run/secrets/reserve-edge-auth.map', '/etc/letsencrypt/reserve-origin/reserve-edge-auth.map'));
    assert.equal(prepareEdge(split, 'cloudflare', cf, 'lightsail'), prepareEdge(split, 'cloudflare', cf));
    assert.throws(() => prepareEdge(split, 'cloudfront', aws, '/tmp/override'), /deployment target/);
});

test('CloudFront의 HTTP-01 리디렉션은 원본 보호를 유지하고 인증 파일만 반환해요', () => {
    for (const source of [base, split]) {
        const servers = text => text.split(/(?=^server\s*\{)/m).filter(block => /^server\s*\{/.test(block));
        const before = servers(source);
        const after = servers(prepareEdge(source, 'cloudfront', aws));
        assert.equal(after.length, before.length);
        let checked = 0;
        after.forEach((server, i) => {
            if (!server.includes('listen 443 ssl;') || server.includes('server_name grafana.')) {
                assert.equal(server, before[i]);
                return;
            }
            const paths = server.match(/location \^~ \/\.well-known\/acme-challenge\/ \{[^}]*\}/g);
            assert.equal(paths?.length, 1);
            assert.match(paths[0], /root \/usr\/share\/nginx\/html\/acme;\s+default_type text\/plain;\s+add_header Cache-Control "no-store" always;\s+try_files \$uri =404;/);
            assert.ok(server.includes('if ($reserve_edge_authenticated = 0) { return 403; }'));
            assert.ok(server.indexOf('if ($reserve_edge_authenticated') < server.indexOf(paths[0]));
            checked++;
        });
        assert.equal(checked, source === split ? 2 : 1);
    }
    const custom = split.replace(/server_name app\.reserve\.it\.kr;(?=\s+ssl_certificate)/,
        '$&\n    location ^~ /.well-known/acme-challenge/ { return 404; }');
    assert.throws(() => prepareEdge(custom, 'cloudfront', aws), /TLS challenge route/);
});

test('CloudFront 뒤에서는 원래 차단된 주소를 그대로 비우고 전달 목록은 검증한 한 주소로 바꿔요', () => {
    for (const value of ['""', '$proxy_add_x_forwarded_for']) {
        const source = split.replaceAll(/proxy_set_header X-Forwarded-For (?:\$proxy_add_x_forwarded_for|"");/g,
            'proxy_set_header X-Forwarded-For ' + value + ';');
        const servers = prepareEdge(source, 'cloudfront', aws).split(/(?=^server\s*\{)/m);
        const apps = servers.filter(s => s.includes('listen 443 ssl;') && s.includes('location ^~ /api/ {'));
        assert.equal(apps.length, 2);
        for (const app of apps) {
            assert.match(app, /if \(\$reserve_edge_authenticated = 0\) \{ return 403; \}/);
            const expected = value === '""' ? '""' : '$remote_addr';
            const proxies = app.match(/proxy_set_header X-Real-IP \$remote_addr;/g).length;
            assert.equal(app.split('proxy_set_header X-Forwarded-For ' + expected + ';').length - 1, proxies);
            assert.doesNotMatch(app, /\$proxy_add_x_forwarded_for/);
        }
    }
    const xff = /proxy_set_header X-Forwarded-For .+;/;
    for (const replacement of ['', 'proxy_set_header X-Forwarded-For $http_x_forwarded_for;',
        'proxy_set_header X-Forwarded-For "";\n        proxy_set_header X-Reserve-Origin $http_x_reserve_origin;']) {
        assert.throws(() => prepareEdge(split.replace(xff, replacement), 'cloudfront', aws), /Unexpected proxy headers/);
    }
});

const load = createRequire(new URL('../../frontend/package.json', import.meta.url))('js-yaml').load;
const jobs = load(read('.github/workflows/CD.yml')).jobs;
const step = name => jobs['deploy-backend'].steps.find(s => s.name === name).with.script;
const cutover = step('Cut over frontend and backend');
const smoke = step('Post-deploy smoke');
function runBash(source) {
    return spawnSync(process.platform === 'win32' ? 'C:/Program Files/Git/bin/bash.exe' : 'bash',
        ['--noprofile', '--norc', '-seu', '-o', 'pipefail'], {input: source, encoding: 'utf8', timeout: 20000});
}

test('도메인을 확정한 뒤 지정한 CDN의 공식 대역만 읽고 전환 전에 신뢰 경계를 비교해요', () => {
    const steps = jobs['stage-release'].steps;
    const prepare = steps.find(s => s.name === 'Prepare approved edge configuration');
    assert.equal(prepare.if, "vars.RESERVE_EDGE_PROVIDER != ''");
    assert.ok(steps.indexOf(prepare) > steps.findIndex(s => s.name === 'Prepare split host configuration'));
    assert.ok(steps.indexOf(prepare) < steps.findIndex(s => s.name === 'Pack release staging files'));
    assert.match(prepare.run, /cloudfront\) ranges=https:\/\/ip-ranges\.amazonaws\.com\/ip-ranges\.json/);
    assert.match(prepare.run, /cloudflare\) ranges=https:\/\/api\.cloudflare\.com\/client\/v4\/ips/);
    assert.match(prepare.run, /node scripts\/prepare-edge\.mjs "\$RESERVE_EDGE_PROVIDER" nginx\/default.conf/);
    assert.match(prepare.run, /nginx\/edge\.conf --lightsail$/m);
    const start = cutover.indexOf('edge_policy() {');
    const end = cutover.indexOf('CURRENT_EDGE=', start);
    assert.ok(start > 0 && end > start && end < cutover.indexOf('trap rollback_cutover'));
    assert.match(cutover, /CURRENT_EDGE=\$\(sudo docker exec nginxserver cat [^\n]+ \| edge_policy\)/);
    assert.match(cutover, /CANDIDATE_EDGE=\$\(edge_policy < "\$NGINX_TEMPLATE"\)/);
    assert.match(cutover, /if \[ "\$CURRENT_EDGE" != "\$CANDIDATE_EDGE" \]; then[^]*?exit 1/);
    const conf = prepareEdge(base, 'cloudfront', aws);
    const rows = [base, conf, conf.replace('root /usr/share/nginx/html/current;', 'root /usr/share/nginx/html/releases/1;'),
        prepareEdge(base, 'cloudflare', cf), conf.replaceAll(v4, '203.0.113.0/24'),
        conf.replace('if ($reserve_edge_authenticated = 0) { return 403; }', '')];
    const result = runBash(cutover.slice(start, end) + '\n' + rows.map(s =>
        "edge_policy <<'FIXTURE'\n" + s + "\nFIXTURE\n").join(''));
    assert.equal(result.status, 0, result.stderr);
    const hashes = result.stdout.trim().split('\n');
    assert.equal(hashes.length, 6);
    assert.equal(hashes[1], hashes[2]);
    assert.equal(new Set(hashes).size, 5);
});

test('일반 배포는 로컬에서 검사하고 CDN은 직접 접근이 거부되어야 공개 주소로 검사해요', () => {
    const start = smoke.indexOf('APP_ROUTE=(');
    const end = smoke.indexOf('curl --fail', start);
    assert.ok(start > 0 && end > start);
    assert.equal(smoke.split('"${APP_ROUTE[@]}"').length - 1, 4);
    assert.equal(smoke.split('"${MARKETING_ROUTE[@]}"').length - 1, 2);
    function route(config, split, code) {
        return runBash([
            "PUBLIC_HOST=app.reserve.it.kr", 'RESERVE_DOMAIN_SPLIT=' + split,
            "sudo() { cat <<'FIXTURE'", config, 'FIXTURE', '}',
            "curl() { printf '%s' " + code + "; }",
            smoke.slice(start, end),
            'printf "%s-%s" "${#APP_ROUTE[@]}" "${#MARKETING_ROUTE[@]}"',
        ].join('\n'));
    }
    const single = prepareEdge(base, 'cloudfront', aws);
    const dual = prepareEdge(split, 'cloudflare', cf);
    for (const [config, separated, args] of [[base, false, '2-2'], [split, true, '2-2'],
        [single, false, '0-0'], [dual, true, '0-0']]) {
        const result = route(config, separated, 403);
        assert.equal(result.status, 0, result.stderr);
        assert.equal(result.stdout, args);
    }
    assert.equal(route(dual, true, 200).status, 1);
    assert.equal(route(single, true, 403).status, 1);
    assert.equal(route(dual, false, 403).status, 1);
});

test('패킷 출처 검증을 끄는 빈 목록, 내부 주소, 잘못된 헤더와 중복 구성을 거부해요', () => {
    for (const cidr of ['0.0.0.0/0', '127.0.0.1/32', '192.168.0.0/16', '10.0.0.0/24', '100.64.0.0/16',
        '169.254.0.0/16', '0.0.0.0/24', '172.31.0.0/16', '203.0.113.0/24;\nallow all', '::1/128']) {
        assert.throws(() => prepareEdge(base, 'cloudflare', { success: true, result: { ...cf.result, ipv4_cidrs: [cidr] } }));
    }
    for (const ipv6_cidrs of [[], ['::/0'], ['::1/128'], ['fe80::/64'], ['2001:db8::/16']]) {
        assert.throws(() => prepareEdge(base, 'cloudflare', { success: true, result: { ...cf.result, ipv6_cidrs } }));
    }
    assert.throws(() => prepareEdge(base, 'cloudflare', { ...cf, success: false }));
    assert.throws(() => prepareEdge(base, 'cloudfront', { ...aws, prefixes: aws.prefixes.slice(1) }));
    assert.throws(() => prepareEdge(base, 'both', aws));
    assert.throws(() => prepareEdge(base + base, 'cloudfront', aws));
    assert.throws(() => prepareEdge(domainSplitHttpNginx(base), 'cloudflare', cf));
});

test('WAF는 차단이나 요청 샘플 저장 없이 집계해요', () => {
    const waf = JSON.parse(read('infra/aws/app-waf-rules.json'));
    assert.equal(waf.length, 3);
    assert.deepEqual(waf.map(rule => rule.Priority), [0, 1, 2]);
    for (const rule of waf) {
        assert.deepEqual(rule.Action ?? rule.OverrideAction, { Count: {} });
        assert.equal(rule.VisibilityConfig.SampledRequestsEnabled, false);
        assert.equal(rule.VisibilityConfig.CloudWatchMetricsEnabled, true);
    }
    assert.equal(waf[0].Statement.ManagedRuleGroupStatement.Name, 'AWSManagedRulesAmazonIpReputationList');
    assert.equal(waf[1].Statement.RateBasedStatement.ScopeDownStatement.ByteMatchStatement.SearchString, '/api/');
    assert.doesNotMatch(JSON.stringify(waf), /Regex(?:PatternSet)?MatchStatement/);
    const login = waf[2].Statement.RateBasedStatement.ScopeDownStatement.OrStatement;
    const paths = login.Statements.map(({ ByteMatchStatement: match }) => {
        assert.deepEqual(match.FieldToMatch, { UriPath: {} });
        assert.equal(match.PositionalConstraint, 'EXACTLY');
        assert.deepEqual(match.TextTransformations, [
            { Priority: 0, Type: 'URL_DECODE' }, { Priority: 1, Type: 'NORMALIZE_PATH' },
        ]);
        return match.SearchString;
    });
    assert.ok(paths.includes('/api/auth/login'));
    assert.ok(paths.includes('/api/v1/auth/login'));
    for (const rule of [waf[1], waf[2]]) {
        const rate = rule.Statement.RateBasedStatement;
        assert.equal(rate.AggregateKeyType, 'IP');
        assert.equal(rate.EvaluationWindowSec, 300);
    }
});
