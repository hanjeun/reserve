import { useMemo, type ReactNode } from 'react';

// 원본을 DOM으로 파싱하지 않아요. 긴 코드도 끝까지 읽고 복사할 수 있도록 색을 입힐 노드 수만 제한해요.
function highlight(html: string) {
    const parts: ReactNode[] = [];
    const tags = /<\/?[a-z][\w:.-]*|<!doctype\b/gi;
    const token = /\s+|\/?>|=|"[^"]*"|'[^']*'|[^\s"'=<>]+/y;
    let start = 0;
    let tag;
    while (parts.length < 3000 && (tag = tags.exec(html))) {
        if (tag.index > start) parts.push(html.slice(start, tag.index));
        parts.push(<span key={tag.index} className="reserve-mail-source__tag">{tag[0]}</span>);
        start = tags.lastIndex;
        let value = false;
        while (parts.length < 3000) {
            token.lastIndex = start;
            const part = token.exec(html)?.[0];
            if (!part) break;
            const end = part === '>' || part === '/>';
            if (/^\s/.test(part)) parts.push(part);
            else if (part === '=') {
                parts.push(part);
                value = true;
            } else {
                const kind = end ? 'tag' : value ? 'value' : 'attr';
                parts.push(<span key={start} className={'reserve-mail-source__' + kind}>{part}</span>);
                value = false;
            }
            start = token.lastIndex;
            if (end) break;
        }
        tags.lastIndex = start;
    }
    parts.push(html.slice(start));
    return parts;
}

export default function MailSource({ html }: { html: string }) {
    const code = useMemo(() => highlight(html), [html]);
    return <pre className="reserve-mail-source" dir="ltr"><code>{code}</code></pre>;
}
