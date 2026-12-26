import { useEffect, useMemo, useRef, useState } from 'react';
import UnderlinedTextButton from '../common/UnderlinedTextButton';
import { useMessage } from '../../hooks';
import useImagePreview from '../../hooks/useImagePreview';
import { mailDocument, type MailDocument } from './mailDocument';
import MailSource from './MailSource';
import type { MailThreadMessage } from '../../api/adminMail';

export type MailView = 'design' | 'text' | 'html';
type OriginalProps = {
    entry: Pick<MailThreadMessage, 'received' | 'text'>;
    html?: string | null;
    initialDocument: MailDocument | null;
    cidImages: ReadonlyMap<string, string>;
    mode: MailView;
};

// 스크립트·폼·팝업·프레임 이동은 허용하지 않고, 부모가 본문 높이와 링크 클릭만 읽는다.
function OriginalFrame({ document, title }: { document: MailDocument; title: string }) {
    const frame = useRef<HTMLIFrameElement>(null);
    const cleanup = useRef<(() => void) | null>(null);
    const { confirm } = useMessage();
    const { handlePreview, previewNode } = useImagePreview();
    useEffect(() => () => cleanup.current?.(), []);

    const loaded = () => {
        cleanup.current?.();
        const element = frame.current;
        const body = element?.contentDocument?.body;
        if (!body || !element) return;
        const measure = () => {
            const rect = body.getBoundingClientRect();
            const height = Math.ceil(Math.max(body.scrollHeight, rect.height) + Math.max(0, rect.top));
            element.style.height = Math.max(48, Math.min(16000, height)) + 'px';
        };
        const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
        observer?.observe(body);
        measure();
        // 링크로 쓰는 이미지는 원래 동작을 유지하고 본문 사진만 공통 뷰어로 연다.
        for (const image of body.querySelectorAll<HTMLImageElement>('img[src^="data:image/" i]')) {
            if (image.closest('a[data-mail-link]')) continue;
            image.setAttribute('role', 'button');
            image.setAttribute('aria-label', image.alt ? image.alt + ' 크게 보기' : '본문 사진 크게 보기');
            image.tabIndex = 0;
            image.style.cursor = 'zoom-in';
        }
        const activate = (event: MouseEvent | KeyboardEvent) => {
            const target = event.target;
            // iframe의 DOM 객체는 부모 창과 생성자가 달라요.
            const view = body.ownerDocument.defaultView;
            if (!event.isTrusted || !view || !(target instanceof view.Element)) return;
            if (target instanceof view.HTMLImageElement && target.matches('img[role="button"][src^="data:image/" i]')) {
                if ('key' in event && !['Enter', ' '].includes(event.key)) return;
                event.preventDefault();
                handlePreview({ url: target.src }, undefined);
                return;
            }
            if ('key' in event && event.key !== 'Enter') return;
            const link = target.closest<HTMLAnchorElement>('a[data-mail-link]');
            if (!link) return;
            event.preventDefault();
            const url = document.links[Number(link.dataset.mailLink)];
            if (!url) return;
            confirm({
                title: '메일의 링크를 열까요?',
                content: <span className="reserve-mail-address">{url}</span>,
                okText: '새 탭에서 열기',
                onOk: () => { window.open(url, '_blank', 'noopener,noreferrer'); },
            });
        };
        body.addEventListener('click', activate);
        body.addEventListener('keydown', activate);
        cleanup.current = () => {
            observer?.disconnect();
            body.removeEventListener('click', activate);
            body.removeEventListener('keydown', activate);
        };
    };
    return <>
        <iframe className="reserve-mail-original" ref={frame} title={title} onLoad={loaded}
            srcDoc={document.srcDoc} sandbox="allow-same-origin" referrerPolicy="no-referrer" />
        {previewNode}
    </>;
}

export default function MailOriginal({ html, entry, cidImages, initialDocument, mode }: OriginalProps) {
    const [remote, setRemote] = useState(false);
    const document = useMemo(() => remote || initialDocument?.inlineIds.size && cidImages.size
        ? mailDocument(html, cidImages, remote) : initialDocument, [html, cidImages, remote, initialDocument]);
    // 태그 보기에서는 발신자가 보낸 HTML을 실행하지 않고 문자열로만 표시해요.
    if (mode === 'html' && html) return <MailSource html={html} />;
    if (mode === 'text' || !document) return <div className="reserve-mail-plain">{entry.text}</div>;
    return <>
        {document.remote && <div className="reserve-mail-view-options">
            <UnderlinedTextButton aria-pressed={remote}
                title="이미지를 표시하면 발신자에게 열람 사실이 알려질 수 있어요."
                onClick={() => setRemote(value => !value)}>{remote ? '외부 이미지 숨기기' : '외부 이미지 표시'}</UnderlinedTextButton>
        </div>}
        <OriginalFrame document={document} title={entry.received ? '받은 메일 원본' : '보낸 메일 원본'} />
    </>;
}
