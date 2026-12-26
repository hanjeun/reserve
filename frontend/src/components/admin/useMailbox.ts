import { useContext, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { WorkspaceActivityContext } from '../layout/workspaceActivity';
import { useFormErrors, useMessage } from '../../hooks';
import useAuthStore from '../../store/useAuthStore';
import { adminKeys } from '../../hooks/queryKeys';
import { API_ENDPOINTS } from '../../constants';
import api from '../../api/axios';
import { currentSession, isCurrentSession } from '../../api/sessionScope';
import { readMailPage, type MailListPage, type MailSummary, type MailThreadMessage } from '../../api/adminMail';
import { InquirySummary } from '../../api/adminMail.gen';
import { sendMailDraft } from '../../services/mailService';

type Feedback = Record<'success' | 'error' | 'warning', (text: string) => void>;
type Target = { id: number; received: boolean };
type TrashOptions = { message: Feedback; onTrashed: (target: Target) => void };
export type ReplyTarget = {
    id: number;
    memberEmail: string;
    title: MailThreadMessage['subject'];
    replySubject: MailThreadMessage['replySubject'];
    status: 'PENDING';
};
type ReplyRequest = { id: number; answer: string; photos: File[]; epoch: number };

export const PAGE_SIZE = 20;
const EMPTY_MAILS: MailSummary[] = [];

export const mailErrorStatus = (error: unknown) => {
    if (!error || typeof error !== 'object') return NaN;
    if ('status' in error && error.status != null) return Number(error.status);
    const response = 'response' in error && error.response;
    return response && typeof response === 'object' && 'status' in response ? Number(response.status) : NaN;
};
export const MAIL_LIMIT_MESSAGE = '메일 발송 요청이 너무 많아요. 잠시 후 다시 시도해주세요.';

export const useMailData = (received: boolean, page: number, search: string, siteInquiries: boolean) => {
    const active = useContext(WorkspaceActivityContext);
    const revision = useAuthStore(state => state.sessionRevision);
    const key = received ? adminKeys.receivedInquiries() : adminKeys.sentMails();
    const scope = [...key, siteInquiries ? 'site-summary' : 'mail-summary', revision];
    const { data, isLoading: loading, isFetching, isPlaceholderData, error, refetch } = useQuery({
        queryKey: [...scope, page, search],
        enabled: active,
        gcTime: 0,
        queryFn: ({ signal }) => readMailPage({ received, siteInquiries, page, search, size: PAGE_SIZE, signal }),
        placeholderData: (previous, query) => scope.every((part, index) => query?.queryKey[index] === part) ? previous : undefined,
    });

    return {
        mails: data?.mails ?? EMPTY_MAILS,
        totalElements: data?.totalElements ?? 0,
        loading, isFetching, isPlaceholderData, error, refetch,
    };
};

export const useTrashMail = ({ message, onTrashed }: TrashOptions) => {
    const queryClient = useQueryClient();
    const { confirm } = useMessage();

    const mutation = useMutation({
        mutationFn: ({ id, received }: Target & { epoch: number }) => api.delete(received
            ? API_ENDPOINTS.INQUIRY.ADMIN_DELETE(id) : API_ENDPOINTS.MAIL.TRASH_SENT(id)),
        onSuccess: (_data, target) => {
            if (!isCurrentSession(target.epoch)) return;
            const queryKey = target.received ? adminKeys.receivedInquiries() : adminKeys.sentMails();
            queryClient.removeQueries({ queryKey: adminKeys.mailPhotos(target.received, target.id), exact: true });
            queryClient.removeQueries({ queryKey: adminKeys.mailAttachments(target.received, target.id) });
            void queryClient.invalidateQueries({ queryKey: adminKeys.mailThreads() });
            queryClient.setQueriesData<MailListPage>({ queryKey }, data => data?.mails?.some(mail => mail.id === target.id) ? {
                ...data, mails: data.mails.filter(mail => mail.id !== target.id), totalElements: Math.max(0, data.totalElements - 1),
            } : data);
            message.success('휴지통으로 옮겼어요.');
            onTrashed(target);
            void queryClient.invalidateQueries({ queryKey });
            void queryClient.invalidateQueries({ queryKey: adminKeys.trash() });
        },
        onError: (_, { epoch }) => { if (isCurrentSession(epoch)) message.error('휴지통으로 옮기지 못했어요.'); },
    });

    const askAndTrash = ({ id, received, subject }: Pick<MailThreadMessage, 'id' | 'received' | 'subject'>) => {
        if (id == null || id <= 0 || !Number.isSafeInteger(id)) return;
        const { epoch } = currentSession();
        return confirm({
            title: received ? '받은 메일을 휴지통으로 옮길까요?' : '보낸 메일을 휴지통으로 옮길까요?',
            content: `"${subject || '(제목 없음)'}" 항목은 휴지통 탭에서 30일 안에 복구할 수 있어요.`,
            okText: '휴지통으로',
            okButtonProps: { danger: true },
            onOk: () => isCurrentSession(epoch) ? mutation.mutateAsync({ id, received, epoch }) : undefined,
        });
    };

    return { askAndTrash, trashing: mutation.isPending };
};

export const useInquiryReply = (message: Feedback) => {
    const client = useQueryClient();
    const [target, setTarget] = useState<ReplyTarget | null>(null);
    const [answer, setAnswer] = useState('');
    const { errors, validate, clearError, resetErrors } = useFormErrors();
    const close = () => { setTarget(null); setAnswer(''); resetErrors(); };
    const queryKey = adminKeys.receivedInquiries();
    const mutation = useMutation({
        mutationFn: ({ id, answer, photos }: ReplyRequest) => sendMailDraft(API_ENDPOINTS.INQUIRY.ADMIN_REPLY(id), { answer }, photos),
        onSuccess: (result, { id, epoch }) => {
            if (!isCurrentSession(epoch)) return;
            const inquiry = InquirySummary.safeParse(result).data;
            // 목록 갱신은 요청한 문의의 답변 결과만 반영해요.
            if (inquiry?.id === id && inquiry.status === 'ANSWERED') {
                client.setQueriesData<MailListPage>({ queryKey }, data => data?.mails ? ({ ...data,
                    // 답변 API의 전체 본문은 목록 캐시에 남기지 않아요.
                    mails: data.mails.map(item => item.id === inquiry.id ? { ...item, status: inquiry.status,
                        statusDisplayName: inquiry.statusDisplayName, answeredAt: inquiry.answeredAt } : item),
                }) : data);
            }
            void client.invalidateQueries({ queryKey });
            void client.invalidateQueries({ queryKey: adminKeys.sentMails() });
            void client.invalidateQueries({ queryKey: adminKeys.mailThreads() });
            message.success('문의 답변 메일을 보냈어요.');
            close();
        },
        onError: (error, { epoch }) => {
            if (!isCurrentSession(epoch)) return;
            const status = mailErrorStatus(error);
            if (status === 409) {
                void client.invalidateQueries({ queryKey });
                void client.invalidateQueries({ queryKey: adminKeys.mailThreads() });
                message.warning('이미 답변이 등록된 문의예요.');
                close();
                return;
            }
            message.error(status === 429 ? MAIL_LIMIT_MESSAGE : '답변 메일 발송을 확인하지 못했어요.');
        },
    });
    const validateAnswer = () => validate((fields: {answer?: string}) => {
        if (!answer.trim()) fields.answer = '답변을 입력해주세요.';
    });
    const submit = (photos: File[]) => {
        if (target && !mutation.isPending) mutation.mutate({ id: target.id, answer: answer.trim(), photos, epoch: currentSession().epoch });
    };
    return { target, setTarget, answer, setAnswer, close, validateAnswer, submit, sending: mutation.isPending, errors, clearError };
};
