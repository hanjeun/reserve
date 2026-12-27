import { useEffect, useRef, useState } from 'react';
import { Spin } from 'antd';
import Pagination from '../common/Pagination';
import { currentSession } from '../../api/sessionScope';
import { loadMailFile } from '../../services/mailAttachmentService';
import type { MailArchiveKind, MailFile } from '../../utils/mailAttachments';
import type { drawMailPdf, MailPdf } from '../../utils/mailPdfPreview';

type PdfPreview = { pdf: MailPdf; render: typeof drawMailPdf };
type Prepared = PdfPreview | { text: string; caption?: string };
type PreviewResult = { file: MailFile } & (Prepared | { failed: true });

const CAPTIONS: Record<MailArchiveKind, string> = {
    docx: '본문 텍스트 미리보기',
    xlsx: '첫 번째 시트의 값 미리보기',
    pptx: '앞 20개 슬라이드의 텍스트 미리보기',
    zip: '압축 파일 목록',
};
const TEXT_BYTES = 64 * 1024;

async function prepare(file: MailFile, signal: AbortSignal): Promise<Prepared> {
    if (!file.kind || file.kind === 'image') throw new Error('Unsupported document type');
    const blob = await loadMailFile(file, signal, true);
    signal.throwIfAborted();
    if (file.kind === 'text') {
        const text = await blob.slice(0, TEXT_BYTES).text();
        return { text: blob.size > TEXT_BYTES ? text + '…' : text };
    }
    const bytes = new Uint8Array(await blob.arrayBuffer());
    signal.throwIfAborted();
    if (file.kind === 'pdf') {
        const { openMailPdf, drawMailPdf } = await import('../../utils/mailPdfPreview');
        return { pdf: await openMailPdf(bytes, signal), render: drawMailPdf };
    }
    const { mailArchivePreview } = await import('../../utils/mailArchivePreview');
    signal.throwIfAborted();
    return { text: mailArchivePreview(bytes, file.kind), caption: CAPTIONS[file.kind] };
}

const Loading = () => <div role="status" aria-label="첨부 파일 미리보기 준비 중" className="reserve-mail-files__loading"><Spin /></div>;
const Failure = () => <p role="alert">이 파일은 미리보기를 열 수 없어요.</p>;

function PdfPages({ pdf, render }: PdfPreview) {
    const canvas = useRef<HTMLCanvasElement>(null);
    const [page, setPage] = useState(1);
    const [result, setResult] = useState<{ page: number; failed?: boolean } | null>(null);
    const busy = result?.page !== page;
    useEffect(() => {
        const target = canvas.current;
        if (!target) return;
        const controller = new AbortController();
        const signal = AbortSignal.any([controller.signal, currentSession().signal]);
        render(pdf, page, target, signal).then(
            () => { if (!signal.aborted) setResult({ page }); },
            () => { if (!signal.aborted) setResult({ page, failed: true }); },
        );
        return () => controller.abort();
    }, [pdf, page, render]);
    return <div className="reserve-mail-pdf">
        {pdf.numPages > 1 && <Pagination current={page} total={pdf.numPages} pageSize={1} showSizeChanger={false}
            simple={{ readOnly: true }} onChange={setPage} />}
        {busy && <Loading />}
        {!busy && result.failed && <Failure />}
        <canvas ref={canvas} hidden={busy || result.failed} role="img" aria-label={`PDF ${page}쪽`} />
    </div>;
}

export default function MailDocumentPreview({ file }: { file: MailFile }) {
    const [result, setResult] = useState<PreviewResult | null>(null);
    useEffect(() => {
        const controller = new AbortController();
        const signal = AbortSignal.any([controller.signal, currentSession().signal]);
        prepare(file, signal).then(
            data => { if (!signal.aborted) setResult({ file, ...data }); },
            () => { if (!signal.aborted) setResult({ file, failed: true }); },
        );
        return () => controller.abort();
    }, [file]);
    if (result?.file !== file) return <Loading />;
    if ('failed' in result) return <Failure />;
    if ('pdf' in result) return <PdfPages pdf={result.pdf} render={result.render} />;
    return <>
        {result.caption && <p className="reserve-mail-files__title">{result.caption}</p>}
        <pre className="reserve-mail-files__text" dir="auto">{result.text}</pre>
    </>;
}
