import { expect, it } from 'vitest';
import { mailDocument } from './mailDocument';

it('preserves email styles and tables inside the restricted document, including embedded and CID images', () => {
    const png = 'data:image/png;base64,QUJD';
    const html = '<!DOCTYPE html><HTML lang="ko"><HEAD class="legacy"><style>.line { color: navy }</style></HEAD>' +
        '<body style="padding:8px"><table><tr><td class="line">합성 소식</td></tr></table>' +
        '<img src="cid:%3Cinline%40example.test%3E"><img src="' + png + '"></body></html>';
    const { srcDoc, remote } = mailDocument(html, new Map([['inline@example.test', png]]));
    expect(srcDoc).toContain('<head><meta http-equiv="Content-Security-Policy"');
    expect(srcDoc).toContain("default-src 'none'");
    expect(srcDoc).toContain("img-src data:");
    expect(srcDoc).toContain('<style>.line { color: navy }</style>');
    expect(srcDoc).toContain('style="padding:8px"');
    expect(srcDoc).toContain('<td class="line">합성 소식</td>');
    expect(srcDoc.split(png)).toHaveLength(3);
    expect(remote).toBe(false);
});

it('contains paragraph margins in the measured body without overriding sender layout', () => {
    const { srcDoc } = mailDocument('<style>body{display:flex}</style><main><p>답장</p></main>');
    expect(srcDoc).toContain('display:flow-root');
    expect(srcDoc.indexOf('display:flow-root')).toBeLessThan(srcDoc.indexOf('body{display:flex}'));
    expect(srcDoc).toContain('<main><p>답장</p></main>');
});

it('keeps the initial document offline and only enables validated HTTPS images for an open message', () => {
    const html = '<img src="//assets.example.test/public.png"><img src="https://127.0.0.1/img">' +
        '<img src="data:image/svg+xml;base64,QQ=="><img src="http://example.test/x"><img src="cid:missing">';
    const closed = mailDocument(html);
    expect(closed.remote).toBe(true);
    expect(closed.srcDoc).not.toContain('src="');
    const opened = mailDocument(html, new Map(), true);
    expect(opened.srcDoc).toContain('img-src data: https://assets.example.test');
    expect(opened.srcDoc).toContain('src="https://assets.example.test/public.png"');
    expect(opened.srcDoc.match(/src="/g)).toHaveLength(1);
});

it('keeps disallowed origins and origins beyond the 32-host limit out of open messages', () => {
    const forbidden = ['https://localhost/banner', 'https://mail.internal/banner', 'https://example.test:8443/banner',
        'https://user@example.test/banner', 'https://[::1]/banner', window.location.origin + '/banner'];
    const hosts = Array.from({ length: 33 }, (_, index) => 'https://cdn' + index + '.example.test/photo');
    const html = [...forbidden, ...hosts, hosts[0] + '/again'].map(src => '<img src="' + src + '">').join('');
    const { srcDoc } = mailDocument(html, new Map(), true);
    for (const src of [...forbidden, hosts[32]]) expect(srcDoc).not.toContain(src);
    expect(srcDoc).toContain('src="' + hosts[31] + '"');
    expect(srcDoc).toContain('src="' + hosts[0] + '/again"');
    expect(srcDoc.match(/src="https:/g)).toHaveLength(33);
});

it('renders only static markup and hands valid links to the parent for explicit confirmation', () => {
    const { srcDoc, links } = mailDocument('<meta http-equiv="refresh" content="0"><base href="/">' +
        '<script>void 0</script><iframe src="/"></iframe><form action="/"><input><b>문의</b></form>' +
        '<a href="https://example.test/path?a=2&amp;b=1" onclick="void 0">보기</a>' +
        '<svg><title>테스트</title></svg><img onerror="void 0"><a href="javascript:void(0)">텍스트</a>');
    expect(srcDoc).not.toMatch(/<script|<iframe|<base |<form|<svg|<input|onclick|onerror| href=|javascript:|http-equiv="refresh"/i);
    expect(srcDoc).toContain('<b>문의</b>');
    expect(srcDoc).toContain('data-mail-link="0"');
    expect(links).toEqual(['https://example.test/path?a=2&b=1']);
});

it('falls back to text when the original cannot be rendered within limits', () => {
    expect(mailDocument(null)).toBeNull();
    expect(mailDocument('<div>'.repeat(150) + 'end')).toBeNull();
    expect(mailDocument('x'.repeat(2 * 1024 * 1024 + 1))).toBeNull();
});

it('places the policy on the real head and applies image restrictions to CSS backgrounds', () => {
    const html = '<html class="<head>"><head><style>.hero{background:url(https://static.example.test/hero.png)}</style></head>' +
        '<body style="background-image:url(cid:logo)"></body></html>';
    const photos = new Map([['logo', 'data:image/png;base64,QUJD']]);
    const closed = mailDocument(html, photos);
    expect(closed.srcDoc).toContain('"><head><meta http-equiv="Content-Security-Policy"');
    expect(closed.srcDoc).toContain('data:image/png;base64,QUJD');
    expect(closed.remote).toBe(true);
    expect(closed.srcDoc).not.toContain('static.example.test');
    expect(mailDocument(html, photos, true).srcDoc).toContain('url("https://static.example.test/hero.png")');
});
