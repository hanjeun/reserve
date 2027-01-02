import { readFile, writeFile } from 'node:fs/promises';
import { isIP } from 'node:net';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const headers = { cloudfront: 'X-Forwarded-For', cloudflare: 'CF-Connecting-IP' };

function networks(rows, family) {
    if (!Array.isArray(rows) || rows.length === 0 || rows.length > 1024) throw new Error('Missing or oversized address list');
    for (const row of rows) {
        if (typeof row !== 'string' || !/^[a-fA-F0-9:.]+\/[1-9][0-9]{0,2}$/.test(row)) throw new Error('Invalid edge prefix');
        const [ip, mask] = row.split('/');
        if (isIP(ip) !== family) throw new Error('Wrong address family');
        if (family === 4) {
            const [a, b] = ip.split('.').map(Number);
            if (+mask < 12 || +mask > 32 || [0, 10, 127].includes(a) || a >= 224 || a === 169 && b === 254
                || a === 172 && b >= 16 && b < 32 || a === 192 && b === 168 || a === 100 && b >= 64 && b <= 127) {
                throw new Error('Expected a narrow public IPv4 prefix');
            }
        } else if (+mask < 28 || +mask > 128 || !/^[23][0-9a-f]{3}:/i.test(ip)) {
            throw new Error('Expected a narrow global IPv6 prefix');
        }
    }
    return [...new Set(rows)].sort();
}

function providerNetworks(provider, ranges) {
    let v4, v6;
    if (provider === 'cloudfront') {
        const select = (rows, key) => rows.filter(row => row.service === 'CLOUDFRONT_ORIGIN_FACING').map(row => row[key]);
        v4 = select(ranges.prefixes, 'ip_prefix');
        v6 = select(ranges.ipv6_prefixes, 'ipv6_prefix');
    } else if (provider === 'cloudflare' && ranges.success === true) {
        v4 = ranges.result.ipv4_cidrs;
        v6 = ranges.result.ipv6_cidrs;
    } else throw new Error('Choose one validated edge provider');
    return [...networks(v4, 4), ...networks(v6, 6)];
}

function prepareProxyHeaders(server) {
    // 하위 업로드 location은 상위의 모든 proxy_set_header를 상속해야 해요.
    const pair = /^([ \t]*)proxy_set_header X-Real-IP \$remote_addr;(\r?\n)\1proxy_set_header X-Forwarded-For (""|\$proxy_add_x_forwarded_for);/gm;
    const headers = server.match(/^\s*proxy_set_header\s+(?:X-Real-IP|X-Forwarded-For)\s/gim);
    if (!headers || headers.length !== 2 * (server.match(pair)?.length ?? 0)
        || /proxy_set_header\s+(?:X-Reserve-Origin|Forwarded|CF-Connecting-IP|True-Client-IP)\s/i.test(server)) {
        throw new Error('Unexpected proxy headers');
    }
    // 기존 전달 차단은 유지하고, 주소가 필요한 구성에는 검증된 한 개의 주소만 전달해요.
    return server.replace(pair, (_, pad, newline, value) => [
        pad + 'proxy_set_header X-Real-IP $remote_addr;',
        pad + 'proxy_set_header X-Forwarded-For ' + (value === '""' ? '""' : '$remote_addr') + ';',
        pad + 'proxy_set_header X-Reserve-Origin "";', pad + 'proxy_set_header Forwarded "";',
        pad + 'proxy_set_header CF-Connecting-IP "";', pad + 'proxy_set_header True-Client-IP "";',
    ].join(newline));
}

// 전달 헤더는 지정한 CDN의 원본 요청 주소와 이 서비스 전용 헤더를 모두 검증한 뒤에만 사용해요.
export function prepareEdge(source, provider, ranges, target = 'container') {
    if (target !== 'container' && target !== 'lightsail') throw new Error('Unknown deployment target');
    if (/reserve_edge_|^\s*(?:set_real_ip_from|real_ip_header|real_ip_recursive)\b/im.test(source)) {
        throw new Error('Review the existing proxy trust boundary first');
    }
    const cidrs = providerNetworks(provider, ranges);
    const peer = cidrs.map(cidr => '    ' + cidr + ' 1;').join('\n');
    const trust = cidrs.map(cidr => '    set_real_ip_from ' + cidr + ';').join('\n');
    // 운영 컨테이너는 인증서 디렉터리만 읽기 전용으로 마운트해요.
    const authMap = target === 'lightsail' && provider === 'cloudfront'
        ? '/etc/letsencrypt/reserve-origin/reserve-edge-auth.map'
        : '/run/secrets/reserve-edge-auth.map';
    const prefix = 'geo $realip_remote_addr $reserve_edge_peer {\n    default 0;\n' + peer + '\n}\n'
        + 'map $http_x_reserve_origin $reserve_edge_authenticated {\n    default 0;\n'
        + '    include ' + authMap + ';\n}\n\n';
    const names = new Set();
    const tls = /listen 443 ssl;\s+listen \[::\]:443 ssl;\s+server_name (app\.reserve\.it\.kr|reserve\.it\.kr www\.reserve\.it\.kr);/;
    const candidate = source.split(/(?=^server\s*\{)/m).map(server => {
        const entry = server.match(tls);
        if (!entry) return server;
        const [match, hosts] = entry;
        if (names.has(hosts)) throw new Error('Unexpected duplicate application host');
        names.add(hosts);
        const guarded = [match, trust, '    real_ip_header ' + headers[provider] + ';', '    real_ip_recursive off;',
            '    if ($reserve_edge_peer = 0) { return 403; }',
            '    if ($reserve_edge_authenticated = 0) { return 403; }',
            '    if ($remote_addr = $realip_remote_addr) { return 403; }'];
        // CloudFront가 HTTP-01 요청도 HTTPS로 보내므로 원본 인증을 통과한 뒤 같은 webroot에서 읽어요.
        if (provider === 'cloudfront') {
            if (server.includes('/.well-known/acme-challenge/')) throw new Error('Review the existing TLS challenge route first');
            guarded.push('    location ^~ /.well-known/acme-challenge/ {',
                '        root /usr/share/nginx/html/acme;',
                '        default_type text/plain;',
                '        add_header Cache-Control "no-store" always;',
                '        try_files $uri =404;',
                '    }');
        }
        return prepareProxyHeaders(server).replace(tls, () => guarded.join('\n'));
    }).join('');
    const split = /server_name app\.reserve\.it\.kr;/.test(source);
    if (!names.has('reserve.it.kr www.reserve.it.kr') || (split && !names.has('app.reserve.it.kr'))) {
        throw new Error('Complete the domain and TLS configuration first');
    }
    return prefix + candidate;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const [provider, source, addresses, output, option, ...extra] = process.argv.slice(2);
    if (!output || extra.length || (option !== undefined && option !== '--lightsail')) {
        throw new Error('Expected provider, nginx source, official address JSON, a new output path and optionally --lightsail');
    }
    const candidate = prepareEdge(await readFile(source, 'utf8'), provider, JSON.parse(await readFile(addresses, 'utf8')),
        option === '--lightsail' ? 'lightsail' : 'container');
    await writeFile(output, candidate, { flag: 'wx', mode: 0o600 });
}
