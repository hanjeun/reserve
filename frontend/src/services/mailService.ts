import type { AxiosRequestConfig } from 'axios';
import type { MailDraftForm } from '../utils/mailDraftStorage';
import api from '../api/axios';
import { isCurrentSession } from '../api/sessionScope';
import { API_ENDPOINTS } from '../constants/api';
import { mailRecipients, readBulkReceipt, recipientError } from './bulkMail';
import { trackMail, trackedMail } from './bulkMailProgress';

const pendingAdminMail = new Map<string, string>();
const sendingAdminMail = new Map<string, Promise<unknown>>();
const toHex = (bytes: ArrayBuffer) => Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
const sha256 = async (bytes: BufferSource) => toHex(await crypto.subtle.digest('SHA-256', bytes));

export async function previewMailDraft(endpoint: string, request: object, signal: AbortSignal) {
    // 미리보기의 서식은 주소에 따라 달라지지 않아요. 전체 주소는 작성 창에서 확인해요.
    const preview = endpoint === API_ENDPOINTS.MAIL.PREVIEW && 'toEmail' in request && typeof request.toEmail === 'string'
        ? { ...request, toEmail: mailRecipients(request.toEmail)[0] } : request;
    const result = await api.post<{ html?: unknown }>(endpoint, preview, { signal });
    if (typeof result?.html !== 'string' || !result.html.startsWith('<!DOCTYPE html>')) {
        throw new Error('메일 미리보기를 불러오지 못했어요. 다시 시도해주세요.');
    }
    return result.html;
}

export function sendMailDraft(endpoint: string, request: object, files: readonly File[], config?: AxiosRequestConfig): Promise<unknown> {
    if (!files.length) return config ? api.post(endpoint, request, config) : api.post(endpoint, request);
    const data = new FormData();
    data.append('request', new Blob([JSON.stringify(request)], { type: 'application/json' }));
    for (const file of files) data.append('photos', file);
    return config ? api.post(endpoint, data, config) : api.post(endpoint, data);
}

export async function sendAdminMailDraft(endpoint: string, request: MailDraftForm, files: readonly File[], adminId: number | string, epoch: number) {
    const error = recipientError(request.toEmail);
    if (error) throw new Error(error);
    const addresses = mailRecipients(request.toEmail);
    const bulk = addresses.length > 1;
    if (bulk) endpoint = API_ENDPOINTS.MAIL.BULK;
    const attachments = await Promise.all(files.map(async file => [file.name, file.type, await sha256(await file.arrayBuffer())]));
    const body = JSON.stringify([endpoint, bulk ? addresses.map(email => email.toLowerCase()) : request.toEmail,
        request.subject, request.body, request.marketing, attachments]);
    const fingerprint = await sha256(new TextEncoder().encode(body));
    if (!isCurrentSession(epoch)) throw new DOMException('로그인 세션이 바뀌었어요.', 'AbortError');

    // 응답이 끊기거나 같은 화면을 다시 열어도 같은 내용은 같은 요청 번호로 보낸다.
    const storageKey = `reserve:admin-mail:${adminId}:${fingerprint}`;
    const key = `${epoch}:${storageKey}`;
    const current = sendingAdminMail.get(key);
    if (current) return current;
    const sending = dispatchAdminMail(String(adminId), fingerprint, endpoint, request, files, epoch);
    sendingAdminMail.set(key, sending);
    try {
        return await sending;
    } finally {
        sendingAdminMail.delete(key);
    }
}

async function dispatchAdminMail(owner: string, fingerprint: string, endpoint: string, request: MailDraftForm, files: readonly File[], epoch: number) {
    const storageKey = `reserve:admin-mail:${owner}:${fingerprint}`;
    let requestId = pendingAdminMail.get(storageKey) ?? trackedMail(owner).find(row => row.fingerprint === fingerprint)?.requestId;
    try { requestId ||= sessionStorage.getItem(storageKey) ?? undefined; } catch { /* 메모리의 요청 번호는 유지한다. */ }
    requestId ||= crypto.randomUUID();
    pendingAdminMail.set(storageKey, requestId);
    try { sessionStorage.setItem(storageKey, requestId); } catch { /* 메모리에서도 재시도할 수 있다. */ }

    const { toEmail, ...content } = request;
    const recipients = mailRecipients(toEmail);
    const bulk = recipients.length > 1;
    const response = await sendMailDraft(endpoint, bulk ? { ...content, recipients } : request, files,
        { headers: { 'Idempotency-Key': requestId } });
    const batch = bulk ? readBulkReceipt(response, recipients.length) : null;
    if (!isCurrentSession(epoch)) throw new DOMException('로그인 세션이 바뀌었어요.', 'AbortError');
    if (batch) trackMail(owner, { batchId: batch.batchId, fingerprint, requestId });
    if (pendingAdminMail.get(storageKey) === requestId) pendingAdminMail.delete(storageKey);
    try {
        if (sessionStorage.getItem(storageKey) === requestId) sessionStorage.removeItem(storageKey);
    } catch { /* 저장소 정리 실패를 발송 실패로 처리하지 않는다. */ }
    return batch ?? response;
}
