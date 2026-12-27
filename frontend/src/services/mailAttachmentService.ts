import api from '../api/axios';
import type { MailAttachmentInfo } from '../api/adminMail';
import { API_ENDPOINTS } from '../constants';
import { mailDownloadName, mailFileKind, MAX_MAIL_BYTES, type MailFile } from '../utils/mailAttachments';

type OriginalAttachment = Omit<MailAttachmentInfo, 'id'> & { original: true; id: string };
export type MailAttachmentSource = (MailAttachmentInfo & { original?: false }) | OriginalAttachment;
type OriginalMail = {
    html?: string | null;
    attachments?: OriginalAttachment[];
    storedContentIds?: Record<number, string>;
};

const positive = (id: unknown): id is number => typeof id === 'number' && Number.isSafeInteger(id) && id > 0;
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;

// 원문과 과거 첨부는 같은 초당 2회 한도를 쓴다. DB에 저장된 파일은 기다리지 않는다.
let nextOriginalAt = 0;
async function originalRead<T>(path: string, options: { signal: AbortSignal; responseType?: 'blob' }) {
    const { signal } = options;
    while (nextOriginalAt > performance.now()) {
        signal.throwIfAborted();
        await new Promise<void>((resolve, reject) => {
            const abort = () => { clearTimeout(timer); reject(signal.reason); };
            const timer = setTimeout(() => {
                signal.removeEventListener('abort', abort);
                resolve();
            }, Math.ceil(nextOriginalAt - performance.now()));
            signal.addEventListener('abort', abort, { once: true });
        });
    }
    signal.throwIfAborted();
    nextOriginalAt = performance.now() + 550;
    return api.get<T>(path, options);
}

export function loadOriginalMail(id: number, signal: AbortSignal) {
    return originalRead<OriginalMail>(API_ENDPOINTS.MAIL.ORIGINAL(id), { signal });
}

export function loadRawMail(id: number, signal: AbortSignal) {
    return originalRead<{ raw: string }>(API_ENDPOINTS.MAIL.RAW(id), { signal });
}

export function mailFileRecord(file: MailAttachmentSource, received: boolean, id: number | null): MailFile | null {
    if (!positive(id) || !file || !positive(file.size) || file.size > MAX_MAIL_BYTES) return null;
    if (file.original ? !received || !uuid.test(file.id) : !positive(file.id)) return null;
    const collection = file.original ? API_ENDPOINTS.MAIL.ORIGINAL_ATTACHMENTS(id) : API_ENDPOINTS.MAIL.ATTACHMENTS(received, id);
    const type = file.contentType?.split(';')[0].trim().toLowerCase();
    const filename = mailDownloadName(file.filename, type);
    return {
        uid: collection + '/' + file.id, filename, contentType: type, size: file.size,
        contentId: file.contentId?.replace(/^<|>$/g, ''), original: Boolean(file.original),
        kind: mailFileKind(filename, type),
    };
}

export async function loadMailFile(file: MailFile, signal: AbortSignal, preview = false): Promise<Blob> {
    if (file.originFileObj) return file.originFileObj;
    const inline = preview && (file.kind === 'image' || file.kind === 'pdf' || file.kind === 'text');
    const path = file.uid + (inline ? '?preview=true' : '');
    const options = { responseType: 'blob', signal } as const;
    const blob = await (file.original ? originalRead<unknown>(path, options) : api.get<unknown>(path, options));
    const type = blob instanceof Blob && blob.type.split(';')[0].trim().toLowerCase();
    if (!(blob instanceof Blob) || !type || blob.size !== file.size
        || (type !== file.contentType && (inline || type !== 'application/octet-stream'))) {
        throw new Error('첨부 파일 형식을 확인할 수 없어요.');
    }
    return blob;
}

export async function loadMailImage(file: MailFile, signal: AbortSignal) {
    const image = await loadMailFile(file, signal, true);
    signal.throwIfAborted();
    return new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        const abort = () => reader.abort();
        signal.addEventListener('abort', abort, { once: true });
        reader.onloadend = () => {
            signal.removeEventListener('abort', abort);
            if (typeof reader.result === 'string' && reader.result && !signal.aborted) resolve(reader.result);
            else reject(signal.reason ?? reader.error ?? new Error('첨부 사진을 불러오지 못했어요.'));
        };
        reader.readAsDataURL(image);
    });
}
