import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { DataState, FilterToolbar, SegmentedControl } from '../common';
import ChatIntroEditorSkeleton from '../chat/ChatIntroEditorSkeleton';
import { ChatIntroPreviewFrame } from '../chat/ChatIntroPreview';
import { AnnouncementItem, NotificationAvatar } from '../chat/ReservationNotificationThread';
import ChatComposer from '../chat/ChatComposer';
import { currentSession, isCurrentSession } from '../../api/sessionScope';
import useAuthStore from '../../store/useAuthStore';
import useChatImageDraft from '../../hooks/useChatImageDraft';
import useMessage from '../../hooks/useMessage';
import { chatKeys } from '../../hooks/queryKeys';
import { chatService } from '../../services';

type AnnouncementOperation = {
    controller: AbortController;
    sending?: boolean;
    dialog?: { destroy(): void };
};
type AnnouncementRequest = { id: string; audience: string; content: string; files: File[] };

const AUDIENCES = [
    { value: 'SELF', label: '나에게만 테스트' },
    { value: 'ALL_MEMBERS', label: '전체 회원' },
];
const MAX_PHOTO_BYTES = 7 * 1024 * 1024;
const number = new Intl.NumberFormat('ko-KR');

export default function AdminAnnouncementComposer() {
    const [audience, setAudience] = useState('SELF');
    const [value, setValue] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const revision = useAuthStore(state => state.sessionRevision);
    const active = useRef<AnnouncementOperation | null>(null);
    const lastRequest = useRef<AnnouncementRequest | null>(null);
    const client = useQueryClient();
    const { message, confirm } = useMessage();
    const status = useQuery({ queryKey: ['admin', 'announcements', 'status', revision],
        queryFn: ({ signal }) => chatService.getAnnouncementAudience('SELF', signal), retry: false, staleTime: 60_000 });
    const ready = status.data?.enabled === true;
    const draft = useChatImageDraft('admin-announcement', { enabled: ready, maxTotalBytes: MAX_PHOTO_BYTES });

    useEffect(() => () => {
        active.current?.controller.abort();
        active.current?.dialog?.destroy();
        active.current = null;
    }, [revision]);

    const review = async () => {
        if (active.current || !ready || !value.trim() && !draft.files.length) return;
        const session = currentSession();
        const controller = new AbortController();
        const operation: AnnouncementOperation = { controller };
        const signal = AbortSignal.any([controller.signal, session.signal]);
        const isCurrent = () => active.current === operation && !signal.aborted && isCurrentSession(session.epoch);
        const finish = () => {
            if (active.current !== operation) return;
            active.current = null;
            setBusy(false);
        };
        active.current = operation;
        setBusy(true);
        setError('');
        try {
            const target = await chatService.getAnnouncementAudience(audience, signal);
            if (!isCurrent()) return;
            if (!target?.enabled || target.audience !== audience || !Number.isSafeInteger(target.recipients) || target.recipients < 1) {
                throw new Error('공지 발송 대상을 확인하지 못했어요.');
            }
            const content = value.trim();
            const files = draft.files;
            const previous = lastRequest.current;
            // 응답을 잃은 뒤 수신자가 늘어도 기존 회원에게 중복 발송하지 않는다.
            const requestId = previous?.audience === audience && previous.content === content && previous.files === files
                ? previous.id : crypto.randomUUID();
            const count = number.format(target.recipients);
            const description = audience === 'SELF' ? '내 RESERVE 알림' : '약관에 동의한 활성 회원의 RESERVE 알림';
            operation.dialog = confirm({
                title: audience === 'SELF' ? '나에게 테스트 공지를 보낼까요?' : '전체 공지를 보낼까요?',
                content: <div>
                    <p>{description}으로 보내요. 발송 대상은 {count}명이에요.</p>
                    {content && <p className="reserve-announcement-confirm-copy">{content}</p>}
                    {files.length > 0 && <p>첨부 사진 {files.length}장</p>}
                </div>,
                okText: audience === 'SELF' ? '테스트 보내기' : '전체 회원에게 보내기', cancelText: '취소', afterClose: finish,
                onOk: async () => {
                    if (!isCurrent() || operation.sending) return;
                    operation.sending = true;
                    lastRequest.current = { id: requestId, audience, content, files };
                    const form = new FormData();
                    form.set('audience', audience);
                    form.set('expectedRecipients', String(target.recipients));
                    form.set('requestId', requestId);
                    form.set('content', content);
                    files.forEach(file => form.append('photos', file));
                    try {
                        const sent = await chatService.publishAnnouncement(form, signal);
                        if (!isCurrent()) return;
                        if (!Number.isSafeInteger(sent?.id) || sent.recipients !== target.recipients)
                            throw new Error('발송 결과를 확인하지 못했어요. 같은 내용으로 다시 확인해주세요.');
                        lastRequest.current = null;
                        setValue('');
                        setAudience('SELF');
                        draft.clear();
                        message.success(`${number.format(sent.recipients)}명의 RESERVE 알림으로 공지를 보냈어요.`);
                        void client.invalidateQueries({ queryKey: ['chat', 'notifications'] });
                        void client.invalidateQueries({ queryKey: chatKeys.unread() });
                    } catch (failure) {
                        if (isCurrent()) setError((failure as Error).message || '공지 발송 결과를 확인하지 못했어요.');
                    }
                },
            });
        } catch (failure) {
            if (isCurrent()) setError((failure as Error).message || '공지 발송 대상을 확인하지 못했어요.');
            finish();
        }
    };

    const preview = { id: 'draft', content: value.trim(), photos: draft.files.map((localFile, position) => ({ localFile, position })) };
    const editor = <div className="reserve-admin-announcement-layout">
        <section className="reserve-chat-intro-card reserve-admin-announcement" aria-label="전체 공지 작성">
            <header className="reserve-chat-intro-card-head">
                <h3>전체 공지 작성</h3>
                <p>공지 내용과 사진을 RESERVE 알림으로 보내요.</p>
            </header>
            <SegmentedControl value={audience} options={AUDIENCES} onChange={setAudience} disabled={busy} aria-label="공지 발송 대상" />
            <ChatComposer value={value} onChange={setValue} onSend={review} disabled={busy} imageEnabled={draft.enabled}
                files={draft.files} onStageFiles={draft.choose} onRemoveFile={draft.remove} onMovePhoto={draft.movePhoto}
                draftScope={draft.scopeKey} attachmentError={draft.selectionError || error} allowDocuments={false}
                attachmentOptions={{ maxBytes: MAX_PHOTO_BYTES }} placeholder="공지 내용을 입력하세요" inputLabel="공지 내용" sendText="발송 대상 확인" />
        </section>
        <section className="reserve-chat-intro-preview" aria-label="RESERVE 알림 미리보기">
            <header className="reserve-chat-intro-preview-head"><strong>미리보기</strong></header>
            <ChatIntroPreviewFrame kind="support" name="RESERVE 알림" avatar={<NotificationAvatar thread />}>
                {preview.content || preview.photos.length ? <ul className="reserve-messenger-notification-list" aria-label="전체 공지"><AnnouncementItem item={preview} /></ul>
                    : <p className="reserve-chat-intro-note">공지 내용과 사진을 추가하면 여기에 보여요.</p>}
            </ChatIntroPreviewFrame>
        </section>
    </div>;
    return <div className="reserve-chat-intro-tab">
        <FilterToolbar onReload={status.refetch} loading={status.isFetching} initialLoading={status.isPending} />
        {status.isError && <DataState state="error" compact subject="공지 발송 설정" error={status.error} onRetry={status.refetch} />}
        {status.isPending ? <ChatIntroEditorSkeleton announcement /> : ready ? editor : !status.isError &&
            <DataState compact kind="notification" title="전체 공지 발송을 준비하고 있어요." />}
    </div>;
}
