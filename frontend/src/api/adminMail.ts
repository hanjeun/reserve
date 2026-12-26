import { API_ENDPOINTS } from '../constants/api';
import api from './axios';
import { InquiryPage, MailThreadPage as threadSchema, SentMailPage } from './adminMail.gen';
import type { InquirySummary, MailThreadPageOutput, SentMailSummary } from './adminMail.gen';

export type { MailAttachmentInfo, MailThreadMessage } from './adminMail.gen';
export type MailThreadPage = MailThreadPageOutput & { hasMore: boolean };
export type ThreadPageParam = { page: number; focus?: boolean; before?: number; after?: number };
export type MailSummary = InquirySummary & SentMailSummary;
export type MailListPage = { mails: MailSummary[]; totalElements: number };

type MailRead = { received: boolean; page: number; signal: AbortSignal };
type ListRead = MailRead & { siteInquiries?: boolean; size: number; search?: string };
type ThreadRead = MailRead & ThreadPageParam & { id: number };

// 세션 전환·권한 오류·요청 취소는 공통 Axios에서 처리하고 성공 응답의 data만 확인해요.
async function getMail(path: string, params: Record<string, string | number | boolean>, signal: AbortSignal) {
    signal.throwIfAborted();
    const data = await api.get<unknown>(path, { params, signal });
    signal.throwIfAborted();
    return data;
}

export async function readMailPage({ received, siteInquiries, page, size, search, signal }: ListRead): Promise<MailListPage> {
    const inbox = received || siteInquiries;
    const path = inbox ? API_ENDPOINTS.INQUIRY.ADMIN_ALL : API_ENDPOINTS.MAIL.SENT;
    const term = search?.trim();
    const data = await getMail(path, { summary: true, page: page - 1, size,
        ...(inbox && { source: siteInquiries ? 'SITE' : 'EMAIL' }), ...(term ? { search: term } : {}) }, signal);
    const result = (inbox ? InquiryPage : SentMailPage).safeParse(data);
    if (!result.success || result.data.content.length > size) throw new Error('메일 목록을 확인할 수 없어요.');
    const { content, page: metadata, totalElements } = result.data;
    // 미리보기가 있는 응답에는 본문이나 답변이 섞여 와도 목록 캐시에 저장하지 않아요.
    for (const row of content) {
        if ('contentPreview' in row) {
            delete row.content;
            delete row.answer;
        }
        if ('bodyPreview' in row) delete row.body;
    }
    return { mails: content, totalElements: metadata?.totalElements ?? totalElements ?? 0 };
}

export async function readMailThread({ received, id, page, signal, focus, before, after }: ThreadRead): Promise<MailThreadPage> {
    if (!Number.isSafeInteger(id) || id <= 0) throw new Error('메일 번호를 확인해 주세요.');
    const params = { page, ...(focus && { focus }), ...(before != null && { before }), ...(after != null && { after }) };
    const data = await getMail(API_ENDPOINTS.MAIL.THREAD(received, id), params, signal);
    const result = threadSchema.safeParse(data);
    if (!result.success) {
        // 대화 분리 전 서버의 목록 형식일 때만 선택한 항목에 남은 본문을 사용해요.
        if (data && typeof data === 'object' && !('messages' in data)
            && (received ? InquiryPage : SentMailPage).safeParse(data).success) {
            return { messages: [], hasMore: false };
        }
        throw new Error('메일 대화를 확인할 수 없어요.');
    }
    const { messages, hasMore = false } = result.data;
    if (messages.some(entry => entry.received && entry.id == null)) throw new Error('문의 번호를 확인할 수 없어요.');
    return { ...result.data, hasMore };
}
