import { renderToReadableStream } from 'react-dom/server';
import { ServerRouter, type EntryContext } from 'react-router';

export default async function render(request: Request, status: number, headers: Headers, context: EntryContext) {
    const stream = await renderToReadableStream(<ServerRouter context={context} url={request.url} />, {
        onError() { status = 500; },
    });
    await stream.allReady;
    headers.set('Content-Type', 'text/html; charset=utf-8');
    return new Response(stream, { status, headers });
}
