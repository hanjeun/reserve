import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { parse, serialize } from 'parse5';
import { guideGroups } from '../guides/paths.js';

const guides = new URL('../guides/', import.meta.url);
const dist = new URL('../dist/', import.meta.url);
const child = (parent, tag) => parent.childNodes.find(node => node.tagName === tag);
const attr = (node, name) => node.attrs.find(item => item.name === name);
const meta = (head, name) => head.childNodes.find(node => node.tagName === 'meta'
    && (attr(node, 'name')?.value === name || attr(node, 'property')?.value === name));

// 별도 라우터의 실행 코드·세션 없이 공개 본문과 메타만 기존 앱에 넣어요.
export function guideDocument(shell, rendered, group) {
    if (!guideGroups.includes(group)) throw new Error('Unknown public guide');
    const page = parse(shell);
    const app = child(page, 'html');
    const head = child(app, 'head');
    const root = child(app, 'body').childNodes.find(node => node.tagName === 'div' && attr(node, 'id')?.value === 'root');
    const guide = child(parse(rendered), 'html');
    const metadata = child(guide, 'head');
    const body = child(guide, 'body');
    const main = child(body, 'main');
    const footer = child(body, 'footer');
    const title = child(metadata, 'title').childNodes[0]?.value;
    const description = attr(meta(metadata, 'description'), 'content').value;
    if (!title || !description || !main || !child(main, 'div') || !footer || !root || root.childNodes.length) {
        throw new Error(`Invalid guide or application shell for ${group}`);
    }
    const canonical = head.childNodes.find(node => node.tagName === 'link' && attr(node, 'rel')?.value === 'canonical');
    const url = attr(canonical, 'href');
    url.value = new URL(`/guide/${group}`, url.value).href;
    attr(meta(head, 'og:url'), 'content').value = url.value;
    child(head, 'title').childNodes[0].value = title;
    for (const name of ['og:title', 'twitter:title']) attr(meta(head, name), 'content').value = title;
    for (const name of ['description', 'og:description', 'twitter:description']) attr(meta(head, name), 'content').value = description;
    main.attrs.push({ name: 'data-prerendered-guide', value: `/guide/${group}` });
    root.childNodes.push(main, footer);
    return serialize(page);
}

if (import.meta.main) {
    const shell = await readFile(new URL('index.html', dist), 'utf8');
    const cli = fileURLToPath(new URL('../node_modules/@react-router/dev/bin.js', import.meta.url));
    execFileSync(process.execPath, [cli, 'build'], { cwd: guides, stdio: 'inherit' });
    for (const group of guideGroups) {
        const path = `guide/${group}/`;
        const html = await readFile(new URL(`dist/client/${path}index.html`, guides), 'utf8');
        const output = guideDocument(shell, html, group);
        await mkdir(new URL(path, dist), { recursive: true });
        await writeFile(new URL(path + 'index.html', dist), output);
    }
}
