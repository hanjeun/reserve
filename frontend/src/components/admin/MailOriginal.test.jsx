import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import MailOriginal from './MailOriginal';
import { mailDocument } from './mailDocument';

vi.mock('../../hooks', () => ({ useMessage: () => ({ confirm: vi.fn() }) }));
vi.mock('../../hooks/useImagePreview', () => ({ default: () => ({ handlePreview: vi.fn(), previewNode: null }) }));
afterEach(() => vi.unstubAllGlobals());

it.each(['<span style="font-size:20px;font-weight:800;color:#3182f6;">RESERVE</span>',
    '<span style="font-size:20px;font-weight:800;color:#3182f6;font-family:Pretendard,sans-serif;">RESERVE</span>'])(
    'keeps the original HTML and styles only our outgoing wordmark (%#)', wordmark => {
        const html = '<html><head></head><body>' + wordmark + '<p style="font-family:serif">RESERVE</p></body></html>';
        const original = mailDocument(html);
        const props = { html, initialDocument: original, cidImages: new Map() };
        const { rerender, container } = render(<MailOriginal {...props} entry={{ received: false }} mode="design" />);
        const frame = screen.getByTitle('보낸 메일 원본');
        expect(frame).toHaveAttribute('sandbox', 'allow-same-origin');
        const preview = frame.getAttribute('srcdoc');
        expect(preview).toContain("default-src 'none'; font-src data:; script-src 'none'");
        expect(preview).toContain('img-src data:');
        expect(preview).toContain('@font-face{font-family:ReserveMail;src:url("data:font/woff2;base64,');
        expect(preview).toContain('.reserve-mail-wordmark{font-family:ReserveMail,');
        expect(preview).toContain('<p style="font-family:serif">RESERVE</p>');
        expect(preview.match(/class="reserve-mail-wordmark"/g)).toHaveLength(1);
        rerender(<MailOriginal {...props} entry={{ received: false }} mode="html" />);
        expect(container.querySelector('code').textContent).toBe(html);
        rerender(<MailOriginal {...props} entry={{ received: true }} mode="design" />);
        expect(screen.getByTitle('받은 메일 원본').getAttribute('srcdoc')).toBe(original.srcDoc);
        expect(original.srcDoc).not.toContain('font-src');
        expect(original.srcDoc).not.toContain('@font-face');
    });

// jsdom은 srcDoc 레이아웃을 계산하지 않아 합성 메일의 표시 폭과 본문 실측값을 주입해요.
function openMail({ observe = true } = {}) {
    let resize;
    let scheduled;
    const cancel = vi.fn();
    const disconnect = vi.fn();
    vi.stubGlobal('requestAnimationFrame', fn => { scheduled = fn; return 1; });
    vi.stubGlobal('cancelAnimationFrame', cancel);
    vi.stubGlobal('ResizeObserver', observe ? class {
        constructor(fn) { resize = fn; }
        observe() {}
        disconnect = disconnect;
    } : undefined);
    const html = '<div style="overflow:hidden"><table width="640"><tr><td>안내</td></tr></table></div>' +
        '<img src="data:image/png;base64,QUJD" alt="사진"><pre>긴 본문</pre>';
    const original = mailDocument(html);
    const { unmount } = render(<MailOriginal html={html} entry={{ received: true }} initialDocument={original}
        mode="design" cidImages={new Map()} />);
    const frame = screen.getByTitle('받은 메일 원본');
    const viewport = frame.parentElement;
    const body = frame.contentDocument.body;
    const size = { available: 320, content: 0, table: 0, image: 0 };
    const width = () => parseFloat(frame.style.width) || size.available;
    Object.defineProperty(viewport, 'clientWidth', { get: () => size.available });
    Object.defineProperty(body, 'scrollWidth', { get: () => Math.max(width(), size.content) });
    Object.defineProperty(body, 'scrollHeight', { get: () => width() < 640 ? 1200 : 800 });
    body.innerHTML = html;
    const image = body.querySelector('img');
    for (const [element, kind] of [[body.querySelector('table'), 'table'], [image, 'image']]) {
        Object.defineProperty(element, 'offsetHeight', { value: 96 });
        Object.defineProperty(element, 'offsetWidth', { get: () => size[kind] });
    }
    return { frame, viewport, size, image, original, unmount, disconnect, cancel,
        resize: () => resize(), flush: () => scheduled() };
}

it('fits the full fixed-width design, remeasures its final height and restores full size after rotation', () => {
    const { frame, viewport, size, original, resize, flush } = openMail();
    size.content = 640;
    fireEvent.load(frame);
    expect(frame.style.width).toBe('640px');
    expect(frame.style.height).toBe('800px');
    expect(frame.style.transform).toBe('scale(0.5)');
    expect(viewport.style.height).toBe('400px');
    size.available = 768;
    resize();
    flush();
    expect(frame.style.width).toBe('');
    expect(frame.style.transform).toBe('');
    expect(viewport.style.height).toBe('');
    expect(frame.getAttribute('srcdoc')).toBe(original.srcDoc);
    expect(frame).toHaveAttribute('sandbox', 'allow-same-origin');
    expect(frame).toHaveAttribute('referrerpolicy', 'no-referrer');
});

it('prefers responsive layouts and also fits headers hidden by a clipping container or loaded later', () => {
    const { frame, size, image, flush, unmount, cancel, disconnect } = openMail();
    fireEvent.load(frame);
    expect(frame.style.transform).toBe('');
    expect(frame.style.height).toBe('1200px');
    expect(frame.getAttribute('srcdoc')).toContain('pre{white-space:pre-wrap');
    expect(image).toHaveAttribute('aria-label', '사진 크게 보기');
    expect(image.tabIndex).toBe(0);
    size.image = 800;
    fireEvent.load(image);
    flush();
    expect(frame.style.transform).toBe('scale(0.4)');
    size.image = 0;
    size.table = 640;
    fireEvent.error(image);
    flush();
    expect(frame.style.transform).toBe('scale(0.5)');
    fireEvent.load(image);
    unmount();
    expect(disconnect).toHaveBeenCalledOnce();
    expect(cancel).toHaveBeenCalledWith(1);
});

it('handles hidden panels, window resize without observers and oversized input within the frame limit', () => {
    const { frame, size, flush } = openMail({ observe: false });
    size.available = 0;
    size.content = 100_000;
    fireEvent.load(frame);
    expect(frame.style.width).toBe('');
    size.available = 320;
    fireEvent.resize(window);
    flush();
    expect(frame.style.width).toBe('4096px');
    size.content = 300;
    fireEvent.resize(window);
    flush();
    expect(frame.style.transform).toBe('');
});
