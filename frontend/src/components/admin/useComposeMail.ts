import { useCallback, useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient, type QueryKey } from '@tanstack/react-query';
import { currentSession, isCurrentSession } from '../../api/sessionScope';
import { API_ENDPOINTS } from '../../constants';
import useFormErrors from '../../hooks/useFormErrors';
import { adminKeys } from '../../hooks/queryKeys';
import { sendAdminMailDraft } from '../../services/mailService';
import { deleteMailDraft, readMailDraft, saveMailDraft } from '../../utils/mailDraftStorage';
import { mailRecipients, readBulkReceipt, recipientError } from '../../services/bulkMail';
import useBulkMailStatus from './useBulkMailStatus';
import type { MailDraft, MailDraftForm } from '../../utils/mailDraftStorage';

type ComposeOptions = {
    message: Record<'info' | 'error' | 'success' | 'warning', (text: string) => void>;
    ownerId: number | string | null;
    draftKey: QueryKey;
    onSendError: (error: Error) => void;
};
type Send = { form: MailDraftForm; photos: File[]; epoch: number; draftId?: string; draftSavedAt?: number };

const EMPTY_FORM: MailDraftForm = { toEmail: '', subject: '', body: '', marketing: false };

export default function useComposeMail({ message, ownerId, draftKey, onSendError }: ComposeOptions) {
    const queryClient = useQueryClient();
    useBulkMailStatus(ownerId, message);
    const [composing, setComposing] = useState(false);
    const [composeForm, setComposeForm] = useState(EMPTY_FORM);
    const [draft, setDraft] = useState<MailDraft | null>(null);
    const readCounter = useRef(0);
    const { errors, validate, clearError, resetErrors } = useFormErrors();

    const resetCompose = useCallback(() => {
        readCounter.current += 1;
        setComposing(false);
        setComposeForm(EMPTY_FORM);
        setDraft(null);
        resetErrors();
    }, [resetErrors]);
    const startCompose = () => { resetCompose(); setComposing(true); };
    useEffect(() => () => { readCounter.current += 1; }, []);

    const openDraft = useCallback(async (id: string) => {
        const read = ++readCounter.current;
        const epoch = currentSession().epoch;
        const current = () => read === readCounter.current && isCurrentSession(epoch);
        try {
            const record = await readMailDraft(ownerId, id);
            if (!current()) return;
            if (!record) {
                message.info('이 브라우저에 남아 있는 메일 초안이 없어요.');
                return;
            }
            resetErrors();
            setDraft(record);
            setComposeForm(record.form);
            setComposing(true);
        } catch {
            if (current()) message.error('메일 초안을 열지 못했어요. 다시 시도해주세요.');
        }
    }, [ownerId, message, resetErrors]);

    const saveDraft = async (photos: File[]) => {
        const epoch = currentSession().epoch;
        await saveMailDraft(ownerId, { id: draft?.id, form: composeForm, photos });
        if (!isCurrentSession(epoch)) throw new DOMException('로그인 세션이 바뀌었어요.', 'AbortError');
        void queryClient.invalidateQueries({ queryKey: draftKey });
        message.success('메일을 임시저장했어요.');
    };

    const sendMutation = useMutation({
        mutationFn: ({ form, photos, epoch }: Send) => {
            if (ownerId == null) throw new Error('관리자 정보를 확인할 수 없어요.');
            return sendAdminMailDraft(API_ENDPOINTS.MAIL.COMPOSE, form, photos, ownerId, epoch);
        },
        onSuccess: async (result, { form, draftId, draftSavedAt, epoch }) => {
            if (!isCurrentSession(epoch)) return;
            const batch = mailRecipients(form.toEmail).length > 1 ? readBulkReceipt(result) : null;
            let removed = true;
            if (draftId) {
                try { removed = await deleteMailDraft(ownerId, draftId, draftSavedAt) !== false; }
                catch { removed = false; }
            }
            if (!isCurrentSession(epoch)) return;
            const notice = batch ? (batch.localOnly ? '모의 발송을 접수했어요.' : '일괄 발송을 접수했어요.') : '메일을 보냈어요.';
            if (removed) message.success(notice);
            else message.warning(notice + ' 남은 초안은 임시보관함에서 확인해주세요.');
            resetCompose();
            if (draftId) void queryClient.invalidateQueries({ queryKey: draftKey });
            if (!batch) void queryClient.invalidateQueries({ queryKey: adminKeys.sentMails() });
        },
        onError: (error, { epoch }) => { if (isCurrentSession(epoch)) onSendError(error); },
    });

    const validateCompose = () => {
        const trimmedEmail = composeForm.toEmail.trim();
        return validate((fields: Partial<Record<keyof MailDraftForm, string>>) => {
            const error = recipientError(trimmedEmail);
            if (error) fields.toEmail = error;
            if (!composeForm.subject.trim()) fields.subject = '제목을 입력해주세요.';
            if (!composeForm.body.trim()) fields.body = '내용을 입력해주세요.';
        });
    };
    const handleComposeSend = (photos: File[]) => {
        if (sendMutation.isPending) return;
        sendMutation.mutate({ form: { ...composeForm, toEmail: composeForm.toEmail.trim() }, photos,
            draftId: draft?.id, draftSavedAt: draft?.savedAt, epoch: currentSession().epoch });
    };
    const changed = (Object.keys(EMPTY_FORM) as (keyof MailDraftForm)[]).some(field => composeForm[field] !== (draft?.form || EMPTY_FORM)[field]);

    return { composing, startCompose, composeForm, setComposeForm, composeSending: sendMutation.isPending,
        resetCompose, validateCompose, handleComposeSend, errors, clearError, changed, initialPhotos: draft?.photos,
        openDraft, saveDraft };
}
