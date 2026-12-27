import { PDFiumWorkerClient, type PDFiumWorkerDocument } from '@hyzyla/pdfium/worker';
import wasmUrl from '@hyzyla/pdfium/pdfium.wasm?url';

export type MailPdf = { document: PDFiumWorkerDocument; numPages: number };

// 뷰어 코드만 같은 출처에서 받고 문서 바이트는 브라우저 작업자 안에서 처리한다.
export async function openMailPdf(bytes: Uint8Array, signal: AbortSignal): Promise<MailPdf> {
    signal.throwIfAborted();
    const response = await fetch(wasmUrl, { signal, mode: 'same-origin', credentials: 'omit', redirect: 'error' });
    if (!response.ok) throw new Error('PDF viewer unavailable');
    const wasmBinary = await response.arrayBuffer();
    signal.throwIfAborted();
    const client = await PDFiumWorkerClient.spawn({ wasmBinary });
    let closed = false;
    const close = () => {
        if (closed) return;
        closed = true;
        void client.destroy().catch(() => {});
    };
    try {
        signal.throwIfAborted();
        signal.addEventListener('abort', close, { once: true });
        const document = await client.loadDocument(bytes);
        const numPages = await document.getPageCount();
        if (numPages < 1) throw new Error('Empty PDF');
        return { document, numPages };
    } catch (error) {
        signal.removeEventListener('abort', close);
        close();
        throw error;
    }
}

export async function drawMailPdf(pdf: MailPdf, pageNumber: number, canvas: HTMLCanvasElement, signal: AbortSignal) {
    signal.throwIfAborted();
    const page = await pdf.document.getPage(pageNumber - 1);
    try {
        const { originalWidth, originalHeight } = await page.getOriginalSize();
        if (!Number.isFinite(originalWidth + originalHeight) || Math.min(originalWidth, originalHeight) < 1) {
            throw new Error('Invalid PDF page');
        }
        signal.throwIfAborted();
        const scale = Math.min(1800 / originalWidth, 2400 / originalHeight);
        const { width, height, data } = await page.render({ scale, colorSpace: 'RGBA', renderFormFields: false });
        signal.throwIfAborted();
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext('2d');
        if (!context) throw new Error('PDF canvas unavailable');
        const pixels = data.buffer instanceof ArrayBuffer
            ? new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength)
            : new Uint8ClampedArray(data);
        context.putImageData(new ImageData(pixels, width, height), 0, 0);
    } finally {
        await page.close().catch(() => {});
    }
}
