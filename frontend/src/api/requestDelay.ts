import type { AxiosProgressEvent } from 'axios';
import { canonicalApiPath } from './apiVersion';
import { UUID_V4 } from '../utils/publicAddress';

type Dismiss = () => void;
type Presenter = (text: string, requireLoader: boolean) => Dismiss | undefined;
type DelayRequest = {
    method?: string;
    url?: string;
    responseType?: string;
    signal?: AbortSignal;
    onDownloadProgress?: (event: AxiosProgressEvent) => void;
    [finish]?: Dismiss;
};
type Notices = readonly [string, string];

const download: Notices = ['파일을 받고 있어요.', '다운로드가 지연되고 있어요.'];
const detailId = '(?:[0-9]+|' + UUID_V4 + ')';
const operations: [RegExp, ...Notices][] = [
    [/^(?:get \/api\/search(?:\/me)?|post \/api\/search\/workspace)$/, '검색 중이에요.', '검색이 지연되고 있어요.'],
    [new RegExp('^get /api/stores(?:/(?:my|' + detailId + '))?$'), '가게 정보를 불러오고 있어요.', '가게 조회가 지연되고 있어요.'],
    [/^(?:post \/api\/stores|put \/api\/stores\/\d+)$/, '가게 정보를 저장하고 있어요.', '가게 정보 저장이 지연되고 있어요.'],
    [/^get \/api\/reservations\/(?:\d+\/)?(?:availability|calendar)$/, '예약 시간을 확인하고 있어요.', '예약 시간 확인이 늦어지고 있어요.'],
    [/^get \/api\/reservations(?:\/(?:my\/page|store|admin\/page|\d+))?$/, '예약 내역을 불러오고 있어요.', '예약 조회가 지연되고 있어요.'],
    [/^(?:post \/api\/reservations|patch \/api\/reservations\/\d+)$/, '예약을 처리하고 있어요.', '예약 처리가 지연되고 있어요.'],
    [/^get \/api\/waiting\/(?:stores|my)$/, '웨이팅을 확인하고 있어요.', '웨이팅 조회가 지연되고 있어요.'],
    [/^post \/api\/waiting\/stores\/\d+\/entries$/, '웨이팅을 접수하고 있어요.', '접수가 지연되고 있어요.'],
    [/^get \/api\/(?:admin\/mail\/(?:sent|(?:sent|received)\/\d+\/thread)|inquiries\/admin\/all)$/, '메일을 불러오고 있어요.', '메일 조회가 지연되고 있어요.'],
    [/^post \/api\/admin\/mail\/bulk$/, '일괄 발송을 접수하고 있어요.', '발송 접수가 지연되고 있어요.'],
    [/^post \/api\/(?:admin\/mail\/compose|inquiries\/admin\/\d+\/reply)$/, '메일을 보내고 있어요.', '메일 발송이 지연되고 있어요.'],
    [/^get \/api\/inquiries\/(?:my|\d+|admin\/(?:\d+|ai-handoffs))$/, '문의를 불러오고 있어요.', '문의 조회가 지연되고 있어요.'],
    [/^post \/api\/inquiries$/, '문의를 보내고 있어요.', '문의 접수가 지연되고 있어요.'],
    [new RegExp('^get /api/(?:feed/posts|promotions/public)(?:/' + detailId + ')?$'), '소식을 불러오고 있어요.', '소식 조회가 지연되고 있어요.'],
];

// 호출 경로만 분류하고 인증·입장 확인·주기 조회·본문 사진에는 안내를 띄우지 않는다.
function messagesFor({ method, url = '', responseType }: DelayRequest): Notices | undefined {
    const path = canonicalApiPath(url);
    if (responseType === 'blob' && method === 'get' && !url.includes('?preview=')
        && /^\/api\/admin\/mail\/(?:received|sent)\/\d+\/(?:original\/)?attachments\/[\da-f-]+$/i.test(path)) return download;
    const request = method + ' ' + path;
    const match = operations.find(([pattern]) => pattern.test(request));
    return match && [match[1], match[2]];
}

let presenter: Presenter | undefined;
const pending = new Set<Dismiss>();
let current: Dismiss | undefined;
const finish = Symbol('finishDelay');

export function subscribeRequestDelay(display: Presenter) {
    presenter = display;
    return () => {
        if (presenter !== display) return;
        for (const stop of pending) stop();
        presenter = undefined;
    };
}

export function startRequestDelay(config: DelayRequest) {
    if (!presenter || config.signal?.aborted) return;
    const messages = messagesFor(config);
    if (!messages) return;
    const { signal, onDownloadProgress } = config;
    const requireLoader = config.method === 'get' && messages !== download;
    let nearlyDone = false;
    let last: string | undefined;
    let close: Dismiss | undefined;
    const show = (index: 0 | 1) => {
        if (current && current !== stop) return;
        const text = nearlyDone ? '파일을 거의 다 받았어요.' : messages[index];
        if (last === text) return;
        const dismiss = presenter?.(text, requireLoader);
        if (!dismiss) return;
        current = stop;
        close = dismiss;
        last = text;
    };
    const stop = () => {
        clearTimeout(early);
        clearTimeout(late);
        clearTimeout(expire);
        signal?.removeEventListener('abort', stop);
        pending.delete(stop);
        delete config[finish];
        if (messages === download) config.onDownloadProgress = onDownloadProgress;
        if (current === stop) {
            current = undefined;
            close?.();
        }
    };
    if (messages === download) {
        config.onDownloadProgress = event => {
            nearlyDone = event.total !== undefined && event.total > 0 && event.loaded < event.total && event.loaded / event.total >= 0.9;
            onDownloadProgress?.(event);
        };
    }
    const early = setTimeout(() => show(0), 2500);
    const late = setTimeout(() => show(1), 8000);
    const expire = setTimeout(stop, 11000);
    pending.add(stop);
    config[finish] = stop;
    signal?.addEventListener('abort', stop, { once: true });
}

export function finishRequestDelay(config?: DelayRequest) {
    config?.[finish]?.();
}
