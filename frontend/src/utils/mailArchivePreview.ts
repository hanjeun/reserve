import { Unzip, UnzipInflate } from 'fflate';
import type { MailArchiveKind } from './mailAttachments';

const XML_FILES = {
    docx: /^word\/document\.xml$/,
    xlsx: /^xl\/(?:sharedStrings|worksheets\/sheet1)\.xml$/,
    pptx: /^ppt\/slides\/slide(?:[1-9]|1\d|20)\.xml$/,
};
const MAX_EXPANDED = 2 * 1024 * 1024;
const MAX_CHARS = 24000;
const CHUNK = 1024;

// ZIP은 목록만 읽고, Office는 본문 XML만 실제 압축 해제량에 상한을 두고 읽는다.
function extract(bytes: Uint8Array, kind: MailArchiveKind) {
    const names: string[] = [];
    const parts = new Map<string, string>();
    let expanded = 0;
    const archive = new Unzip(entry => {
        if (names.length >= 1024 || entry.name.length > 512) throw new Error('Too many archive entries');
        names.push(entry.name);
        if (kind === 'zip' || !XML_FILES[kind]?.test(entry.name)) return;
        if ((entry.originalSize ?? 0) > MAX_EXPANDED || parts.has(entry.name)) throw new Error('Invalid Office part');
        const decoder = new TextDecoder('utf-8', { fatal: true });
        let xml = '';
        entry.ondata = (error, chunk, final) => {
            if (error) throw error;
            expanded += chunk.length;
            if (expanded > MAX_EXPANDED) throw new Error('Office preview limit exceeded');
            xml += decoder.decode(chunk, { stream: !final });
            if (final) parts.set(entry.name, xml);
        };
        entry.start();
    });
    archive.register(UnzipInflate);
    for (let i = 0; i < bytes.length; i += CHUNK) archive.push(bytes.subarray(i, i + CHUNK), i + CHUNK >= bytes.length);
    return { names, parts };
}

function parsePart(xml: string | undefined) {
    if (!xml || /<!DOCTYPE|<!ENTITY|<\?(?!xml\s)/i.test(xml)) throw new Error('Unsupported XML');
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    if (doc.querySelector('parsererror')) throw new Error('Unreadable Office data');
    // 중첩된 텍스트를 반복해서 펼치기 전에 구조와 요소 수를 제한한다.
    let remaining = 60_000;
    function check(node: Element, depth: number) {
        if (depth > 48 || --remaining < 0) throw new Error('Complex Office data');
        if (node.firstElementChild && (node.localName === 't' || node.localName === 'v')) throw new Error('Invalid text');
        for (let child = node.firstElementChild; child; child = child.nextElementSibling) check(child, depth + 1);
    }
    check(doc.documentElement, 0);
    return doc;
}

const nodes = (element: Document | Element, tag: string) => element.getElementsByTagNameNS('*', tag);
function cellText(item: Element) {
    let text = '';
    for (const part of nodes(item, 't')) {
        text += part.textContent;
        if (text.length > MAX_CHARS) return text.slice(0, MAX_CHARS) + '…';
    }
    return text;
}

function spreadsheet(parts: ReadonlyMap<string, string>) {
    const shared = parts.get('xl/sharedStrings.xml');
    const strings = shared ? Array.from(nodes(parsePart(shared), 'si'), cellText) : [];
    const doc = parsePart(parts.get('xl/worksheets/sheet1.xml'));
    const lines = [];
    let length = 0;
    for (const row of nodes(doc, 'row')) {
        const values = [];
        for (const cell of nodes(row, 'c')) {
            const value = nodes(cell, 'v')[0]?.textContent ?? cellText(cell);
            const content = cell.getAttribute('t') === 's' ? strings[Number(value)] || '' : value;
            values.push(content);
            length += content.length + 1;
            if (length >= MAX_CHARS) break;
        }
        lines.push(values.join('\t'));
        if (length >= MAX_CHARS || lines.length >= 200) break;
    }
    return lines.join('\n');
}

export function mailArchivePreview(bytes: Uint8Array, kind: MailArchiveKind) {
    const { names, parts } = extract(bytes, kind);
    let text;
    if (kind === 'zip') text = names.filter(name => !name.endsWith('/')).join('\n');
    else if (kind === 'xlsx') text = spreadsheet(parts);
    else {
        const pages = [...parts.keys()].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
        text = pages.map(name => Array.from(nodes(parsePart(parts.get(name)), 'p'), cellText).join('\n')).join('\n\n');
    }
    if (!text.trim()) throw new Error('No readable preview');
    return text.length > MAX_CHARS ? text.slice(0, MAX_CHARS) + '…' : text;
}
