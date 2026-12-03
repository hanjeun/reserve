import api from '../api/axios';
import { isCurrentSession } from '../api/sessionScope';

const pendingAdminMail = new Map();
const toHex = bytes => Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
const sha256 = async bytes => toHex(await crypto.subtle.digest('SHA-256', bytes));

export async function previewMailDraft(endpoint, request, signal) {
    const result = await api.post(endpoint, request, { signal });
    if (typeof result?.html !== 'string' || !result.html.startsWith('<!DOCTYPE html>')) {
        throw new Error('메일 미리보기를 불러오지 못했어요. 다시 시도해주세요.');
    }
    return result.html;
}

export function sendMailDraft(endpoint, request, photos, config) {
    let data = request;
    if (photos.length) {
        data = new FormData();
        data.append('request', new Blob([JSON.stringify(request)], { type: 'application/json' }));
        for (const photo of photos) data.append('photos', photo);
    }
    return config ? api.post(endpoint, data, config) : api.post(endpoint, data);
}

export async function sendAdminMailDraft(endpoint, request, photos, adminId, epoch) {
    const attachments = await Promise.all(photos.map(async photo => [photo.type, await sha256(await photo.arrayBuffer())]));
    const body = JSON.stringify([endpoint, request.toEmail, request.subject, request.body, request.marketing, attachments]);
    const fingerprint = await sha256(new TextEncoder().encode(body));
    if (!isCurrentSession(epoch)) throw new DOMException('로그인 세션이 바뀌었어요.', 'AbortError');

    // 응답이 끊기거나 같은 화면을 다시 열어도 같은 내용은 같은 요청 번호로 보낸다.
    const storageKey = `reserve:admin-mail:${adminId}:${fingerprint}`;
    let requestId = pendingAdminMail.get(storageKey);
    try { requestId ||= sessionStorage.getItem(storageKey); } catch { /* 메모리의 요청 번호는 유지한다. */ }
    requestId ||= crypto.randomUUID();
    pendingAdminMail.set(storageKey, requestId);
    try { sessionStorage.setItem(storageKey, requestId); } catch { /* 메모리에서도 재시도할 수 있다. */ }

    const result = await sendMailDraft(endpoint, request, photos, { headers: { 'Idempotency-Key': requestId } });
    if (pendingAdminMail.get(storageKey) === requestId) pendingAdminMail.delete(storageKey);
    try {
        if (sessionStorage.getItem(storageKey) === requestId) sessionStorage.removeItem(storageKey);
    } catch { /* 저장소 정리 실패를 발송 실패로 처리하지 않는다. */ }
    return result;
}
