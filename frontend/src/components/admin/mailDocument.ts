import { parse, parseFragment, serialize, type DefaultTreeAdapterTypes as Tree } from 'parse5';

// 외부 리소스를 가져오지 않는 파서에서 먼저 표시용 HTML만 남긴다.
const MAIL_TAGS = new Set(('html head body style div span p br hr center blockquote pre code a img picture ' +
    'table thead tbody tfoot tr th td caption colgroup col ul ol li dl dt dd ' +
    'article section header footer main aside address figure figcaption h1 h2 h3 h4 h5 h6 ' +
    'em strong b i u s small sub sup big font mark ins del abbr cite q tt strike wbr bdi bdo time').split(' '));
const VISUAL_ATTRIBUTES = new Set(('id class style lang dir title align valign width height border ' +
    'color bgcolor face size cellpadding cellspacing colspan rowspan nowrap scope role alt aria-label ' +
    'aria-hidden media start type').split(' '));
const IMAGE_DATA = /^data:image\/(?:png|jpe?g|gif|webp|avif);base64,[a-z0-9+/=\s]+$/i;
const LIMIT = 2 * 1024 * 1024;

function webUrl(value: string | undefined) {
    try {
        if (!value) return null;
        const url = new URL(value);
        return url.protocol === 'https:' && !url.username && !url.password ? url : null;
    } catch {
        return null;
    }
}

function cidKey(value: string) {
    try {
        return decodeURIComponent(value.slice(4)).replace(/^<|>$/g, '');
    } catch {
        return '';
    }
}

function mailImage(value: string, cidImages: ReadonlyMap<string, string> | undefined, inlineIds: Set<string>, remoteOrigins: Set<string>, showRemote: boolean) {
    const source = value.trim();
    if (/^cid:/i.test(source)) {
        const id = cidKey(source);
        if (id) inlineIds.add(id);
        const data = cidImages?.get(id);
        return data && IMAGE_DATA.test(data) ? data : null;
    }
    if (IMAGE_DATA.test(source)) return source;
    const url = webUrl(source.startsWith('//') ? 'https:' + source : source);
    if (!url || url.port || url.origin === globalThis.location?.origin ||
        !/^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}$/i.test(url.hostname) ||
        /\.(?:local|localhost|internal|home|lan)$/i.test(url.hostname)) return null;
    if (remoteOrigins.size >= 32 && !remoteOrigins.has(url.origin)) return null;
    remoteOrigins.add(url.origin);
    return showRemote ? url.href : null;
}

export type MailDocument = { srcDoc: string; links: string[]; inlineIds: Set<string>; remote: boolean };

export function mailDocument(html?: string | null, cidImages?: ReadonlyMap<string, string>, showRemote = false): MailDocument | null {
    if (!html?.trim() || html.length > LIMIT) return null;
    const remoteOrigins = new Set<string>();
    const inlineIds = new Set<string>();
    const links: string[] = [];
    let remaining = 20_000;
    let imageBudget = 6 * LIMIT;
    const imageSource = (value: string) => {
        const source = mailImage(value, cidImages, inlineIds, remoteOrigins, showRemote);
        if (!source || source.length > imageBudget) return null;
        imageBudget -= source.length;
        return source;
    };
    // 배경 이미지도 본문 사진과 같은 선택과 크기 제한을 따른다.
    const backgrounds = (style: string) => style.replace(
        /\burl\(\s*(['"]?)((?:cid:|(?:https?:)?\/\/)[^"'()\\\s]{1,4096})\1\s*\)/gi,
        (_match, _quote, path) => 'url("' + (imageSource(path) || 'data:,') + '")',
    );
    const clean = (element: Tree.Document | Tree.Element, depth: number) => {
        if (depth > 96) throw new RangeError('Mail nesting limit');
        const children: Tree.ChildNode[] = [];
        for (const child of element.childNodes) {
            if (--remaining < 0) throw new RangeError('Mail node limit');
            if ('value' in child && child.nodeName === '#text') {
                if ('tagName' in element && element.tagName === 'style') child.value = backgrounds(child.value);
                children.push(child);
                continue;
            }
            if (!('tagName' in child) || child.namespaceURI !== 'http://www.w3.org/1999/xhtml') continue;
            const name = child.tagName;
            if (!MAIL_TAGS.has(name)) {
                if (name === 'form' || name === 'fieldset' || name === 'label') {
                    clean(child, depth + 1);
                    children.push(...child.childNodes);
                }
                continue;
            }
            const raw = child.attrs;
            child.attrs = name === 'head' ? [] : raw.filter(attr => !attr.namespace && VISUAL_ATTRIBUTES.has(attr.name));
            const style = child.attrs.find(attr => attr.name === 'style');
            if (style) style.value = backgrounds(style.value);
            const imageAttr = name === 'img' ? 'src' : 'background';
            const value = raw.find(attr => attr.name === imageAttr)?.value;
            if (value) {
                const src = imageSource(value);
                if (src) child.attrs.push({ name: imageAttr, value: src });
            }
            if (name === 'a') {
                // 프레임 안에서 바로 이동하지 않고 실제 목적지를 관리자가 확인한다.
                const target = webUrl(raw.find(attr => attr.name === 'href')?.value);
                if (target) {
                    child.attrs.push({ name: 'data-mail-link', value: String(links.length) },
                        { name: 'role', value: 'link' }, { name: 'tabindex', value: '0' });
                    links.push(target.href);
                }
            }
            clean(child, depth + 1);
            children.push(child);
        }
        element.childNodes = children;
    };
    try {
        const document = parse(html);
        clean(document, 0);
        const img = showRemote ? ['data:', ...remoteOrigins] : ['data:'];
        const policy = "default-src 'none'; script-src 'none'; base-uri 'none'; form-action 'none'; " +
            "style-src 'unsafe-inline'; img-src " + img.join(' ');
        const root = document.childNodes.find((node): node is Tree.Element => 'tagName' in node && node.tagName === 'html');
        const head = root?.childNodes.find((node): node is Tree.Element => 'tagName' in node && node.tagName === 'head');
        if (!head) return null;
        // 문단 여백이 body 밖으로 빠지면 iframe 높이에서 마지막 줄의 여백이 누락돼요.
        const security = '<meta http-equiv="Content-Security-Policy" content="' + policy + '">' +
            '<meta name="referrer" content="no-referrer"><meta name="viewport" content="width=device-width, initial-scale=1">' +
            '<style>html{color-scheme:light}body{margin:0;display:flow-root;overflow-wrap:anywhere}img,table{max-width:100%}' +
            'img{height:auto}pre{white-space:pre-wrap;overflow-wrap:anywhere}' +
            'a[data-mail-link]{cursor:pointer;color:LinkText;text-decoration:underline}' +
            '@media(prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}</style>';
        head.childNodes.unshift(...parseFragment(head, security, {}).childNodes);
        const srcDoc = '<!doctype html>' + serialize(document);
        return { srcDoc, links, inlineIds, remote: remoteOrigins.size !== 0 };
    } catch (error) {
        if (error instanceof RangeError) return null;
        throw error;
    }
}
