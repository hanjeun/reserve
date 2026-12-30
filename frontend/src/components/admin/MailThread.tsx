import { useContext, useState, type ReactNode } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { readMailThread, type MailSummary, type MailThreadMessage, type MailAttachmentInfo, type MailThreadPage, type ThreadPageParam } from '../../api/adminMail';
import { adminKeys } from '../../hooks/queryKeys';
import { WorkspaceActivityContext } from '../layout/workspaceActivity';
import { Button, DataState } from '../common';
import {
    CheckCircleOutlined, CheckOutlined, ClockCircleOutlined, CopyOutlined, DeleteOutlined, FileTextOutlined,
    FolderOutlined, HourglassOutlined, MailOutlined, PaperClipOutlined, SendOutlined,
} from '../common/icons';
import { Bone } from '../common/Skeletons';
import DetailInfoRows from '../common/DetailInfoRows';
import IconTool from '../common/IconTool';
import SvgIcon from '../common/SvgIcon';
import useCopyFeedback from '../../hooks/useCopyFeedback';
import UnderlinedTextButton from '../common/UnderlinedTextButton';
import CopyableText from '../common/CopyableText';
import MailOriginal, { type MailView } from './MailOriginal';
import MailAttachments from './MailAttachments';
import type { ReplyTarget } from './useMailbox';
import useMailAttachments, { type MailAttachmentsState } from './useMailAttachments';
import useMailSelection from './useMailSelection';

type Entry = MailThreadMessage & { categoryDisplayName?: string | null };
type ThreadProps = {
    received: boolean;
    mailId: number;
    ownerId?: number | string | null;
    mail?: MailSummary;
    selectedName?: string | null;
    formatDate: (time: string) => string;
    onReply?: (target: ReplyTarget) => void;
    onTrash?: (message: Entry) => void;
    trashing?: boolean;
    back?: ReactNode;
    children?: ReactNode;
};
type HeaderProps = Pick<ThreadProps, 'formatDate' | 'onReply' | 'onTrash' | 'trashing' | 'selectedName'> & {
    entry: Entry;
    selected: boolean;
};
type ToolProps = {
    entry: Entry;
    mode?: MailView;
    formatted?: boolean;
    toggle?: (next: MailView) => void;
};
type Files = Omit<MailAttachmentsState, 'html' | 'document' | 'cidImages' | 'inlineLoading'>;
const EMPTY_FILES: MailAttachmentInfo[] = [];

function directionLabel(received: boolean, inboundEmail?: boolean | null, reply = false) {
    if (!received) return reply ? '보낸 답장' : '보낸 메일';
    if (reply) return '받은 답장';
    return inboundEmail === false ? '받은 문의' : '받은 메일';
}

function Subject({ direction, value, back }: { direction: string; value?: string | null; back?: ReactNode }) {
    const label = <h5 className="reserve-mail-direction">{direction}</h5>;
    return <>
        {back ? <div className="reserve-mail-heading">{back}{label}</div> : label}
        <h4 className="reserve-mail-subject">{value?.trim() || '(제목 없음)'}</h4>
    </>;
}

function TextGlyph() { return <path d="M5 7V4h14v3M12 4v16m-4 0h8" />; }
function HtmlGlyph() { return <path d="m7 7-5 5 5 5m10-10 5 5-5 5M14 4l-4 16" />; }

function ThreadMessage({ entry, active, ownerId, ...header }: HeaderProps & { active: boolean; ownerId?: ThreadProps['ownerId'] }) {
    const [view, setView] = useState<MailView>('design');
    const { html, document, cidImages, inlineLoading, ...attachments } = useMailAttachments({
        received: entry.received, id: entry.id, ownerId, enabled: active,
        files: entry.attachments ?? EMPTY_FILES, originalHtml: entry.html,
        originalAvailable: entry.originalAvailable === true && entry.inboundEmail !== false,
    });
    const mode = document ? view : 'text';
    const toggle = (next: MailView) => setView(current => current === next ? 'design' : next);
    return <>
        <MessageHeader entry={entry} attachments={attachments} {...header}
            mode={mode} toggle={toggle} formatted={Boolean(document)} />
        <div className="reserve-mail-entry-body">
            <MailOriginal html={html} entry={entry} initialDocument={document} cidImages={cidImages} mode={mode}
                allowRemote={active && header.selected && !inlineLoading} />
        </div>
    </>;
}

function BodyTools({ entry, mode, toggle, formatted }: ToolProps) {
    const { copied, copy } = useCopyFeedback(entry.text);
    return <div className="reserve-mail-body-tools" role="group" aria-label="본문 도구">
        <IconTool label={copied ? '본문 텍스트 복사됨' : '본문 텍스트 복사'}
            icon={copied ? <CheckOutlined aria-hidden="true" /> : <CopyOutlined aria-hidden="true" />}
            onClick={copy} disabled={!entry.text} />
        {toggle && <>
            <IconTool label="글자로만 보기" icon={<SvgIcon className="anticon" glyph={TextGlyph} />}
                pressed={mode === 'text'} active={mode === 'text'} disabled={!formatted || !entry.text}
                onClick={() => toggle('text')} />
            <IconTool label={entry.reconstructedHtml ? '재구성된 HTML 보기' : 'HTML 태그 보기'}
                icon={<SvgIcon className="anticon" glyph={HtmlGlyph} />} disabled={!formatted}
                pressed={mode === 'html'} active={mode === 'html'} onClick={() => toggle('html')} />
        </>}
    </div>;
}

function MessageHeader({ entry, formatDate, selected, selectedName, onReply, onTrash, trashing, attachments, mode, toggle, formatted }: HeaderProps & ToolProps & { attachments?: Files }) {
    const { id, received, email, status, text } = entry;
    const at = entry.mailInstant ?? entry.at;
    const canReply = onReply && received && status === 'PENDING' && !!email && id != null;
    // 과거 문의에만 남은 답변은 별도 메일 ID가 없어 단독으로 이동할 수 없어요.
    const canTrash = onTrash && id !== null && Number.isSafeInteger(id) && id > 0;
    const category = entry.inboundEmail ? '지원 이메일' : entry.categoryDisplayName;
    return <>
        <DetailInfoRows className="reserve-mail-info" rows={[
            ...(received ? [{ Icon: FileTextOutlined, label: '문의 번호', value: <CopyableText value={id} label="문의 번호" /> }] : []),
            ...(received && status ? [{ Icon: status === 'PENDING' ? HourglassOutlined : CheckCircleOutlined,
                label: '상태', value: status === 'PENDING' ? '답변 대기' : '답변 완료' }] : []),
            ...(received && category ? [{ Icon: FolderOutlined, label: '종류', value: category }] : []),
            { Icon: MailOutlined, label: received ? '보낸 사람' : '받는 사람',
                value: email || selectedName || (received ? '받은 문의' : '주소 없음') },
            { Icon: ClockCircleOutlined, label: received ? '받은 시간' : '보낸 시간',
                value: at ? <time>{formatDate(at)}</time> : '—' },
            ...(attachments?.files.length ? [{ Icon: PaperClipOutlined, label: '첨부 파일',
                value: <MailAttachments {...attachments} detail /> }] : []),
        ]} />
        {(text || formatted || canReply || canTrash) && <div className="reserve-mail-actions" role="group"
            aria-label={selected ? '선택한 메일 작업' : '대화 메일 작업'}>
            {(text || formatted) && <BodyTools entry={entry} mode={mode} toggle={toggle} formatted={formatted} />}
            {(canReply || canTrash) && <div className="reserve-mail-message-actions">
                {canReply && <Button variant="ghost-sm-primary" size="md"
                    onClick={() => onReply({ id, memberEmail: email, title: entry.subject,
                        replySubject: entry.replySubject, status })}><SendOutlined aria-hidden="true" /> 답변하기</Button>}
                {canTrash && <Button variant="ghost-sm" size="md" onClick={() => onTrash(entry)} disabled={trashing}>
                    <DeleteOutlined aria-hidden="true" /> 휴지통
                </Button>}
            </div>}
        </div>}
    </>;
}

function threadRows(pages: MailThreadPage[]) {
    const entries = new Map<string, Entry>();
    // 새 답장이 페이지 경계를 옮겨도 한 메시지는 한 번만 표시한다.
    for (const [page, result] of pages.entries()) {
        const rows = result.messages || [];
        for (let i = rows.length - 1; i >= 0; i--) {
            const entry = rows[i];
            const key = entry.id == null ? 'legacy-' + (rows[i - 1]?.id ?? (page + '-' + i))
                : (entry.received ? 'in-' : 'out-') + entry.id;
            if (!entries.has(key)) entries.set(key, entry);
        }
    }
    return Array.from(entries).reverse();
}

export default function MailThread({ received, mailId, ownerId, mail, selectedName, formatDate, onReply, onTrash, trashing, back, children }: ThreadProps) {
    const active = useContext(WorkspaceActivityContext);
    const thread = useInfiniteQuery({
        queryKey: adminKeys.mailThread(received, mailId, ownerId),
        queryFn: ({ signal, pageParam }) => readMailThread({ received, id: mailId, ...pageParam, signal }),
        initialPageParam: { page: 0, focus: true } as ThreadPageParam,
        // 기존 페이지 번호 방식은 최신 페이지가 앞에 있어요.
        getNextPageParam: (last, pages): ThreadPageParam | undefined => last.olderCursor
            ? { page: 0, focus: true, before: last.olderCursor } : last.hasMore ? { page: pages.length } : undefined,
        getPreviousPageParam: (first): ThreadPageParam | undefined => first.newerCursor
            ? { page: 0, focus: true, after: first.newerCursor } : undefined,
        enabled: active, retry: false, gcTime: 0, refetchOnWindowFocus: false,
    });
    const error: Error & { response?: { status?: number }; status?: number } | null = thread.error;
    const summary = mail && {
        id: mailId, received, status: mail.status, replySubject: mail.replySubject,
        inboundEmail: mail.inboundEmail, categoryDisplayName: mail.categoryDisplayName,
        email: received ? mail.memberEmail : mail.toEmail, at: mail.mailInstant ?? (received ? mail.createdAt : mail.sentAt),
        subject: received ? mail.title : mail.subject, text: received ? mail.content : mail.body,
    };
    const title = <Subject direction={directionLabel(received, summary?.inboundEmail)} value={summary?.subject} back={back} />;
    const blocked = [401, 403, 404].includes(Number(error?.response?.status ?? error?.status));
    const entries = threadRows(thread.data?.pages ?? []);
    const selectionVisible = entries.some(([, entry]) => entry.received === received && entry.id === mailId);
    const selection = useMailSelection(active && selectionVisible && !blocked, received, mailId);
    if (error && (!thread.data || blocked)) return <>{title}
        <DataState compact state="error" subject="메일 대화" error={error} onRetry={() => thread.refetch()} retrying={thread.isFetching} />
    </>;
    const selectedHeader = summary && <MessageHeader entry={summary} selected selectedName={selectedName}
        formatDate={formatDate} onReply={onReply} onTrash={onTrash} trashing={trashing} />;
    if (!thread.data) return <>{title}<div className="reserve-mail-loading" aria-busy="true">
        {selectedHeader}
        <Bone width="96%" height={13} /><Bone width="68%" height={13} />
    </div></>;
    if (!entries.length) return <>{title}{selectedHeader}{children ?? <DataState compact state="error"
        title="메일 본문을 불러오지 못했어요." onRetry={() => thread.refetch()} retrying={thread.isFetching} />}</>;
    return <>
        {!selectionVisible && summary ? title : null}
        <section aria-label="메일 대화" className="reserve-mail-thread">
            {!selectionVisible && selectedHeader}
            {thread.error && !thread.isFetchPreviousPageError
                ? <DataState compact state="error" subject="메일 대화" error={thread.error}
                    onRetry={() => thread.isFetchNextPageError ? thread.fetchNextPage() : thread.refetch()} retrying={thread.isFetching} />
                : thread.hasNextPage && <UnderlinedTextButton disabled={thread.isFetching}
                    onClick={() => thread.fetchNextPage()}>{selectionVisible ? '이전 메일 더 보기' : '선택한 메일 찾기 · 이전 대화 더 보기'}</UnderlinedTextButton>}
            {entries.map(([key, entry], index) => {
                const selected = received === entry.received && entry.id === mailId;
                const reply = index > 0 && entries[index - 1][1].received !== entry.received;
                const item = selected && summary ? { ...entry,
                    categoryDisplayName: summary.categoryDisplayName, inboundEmail: entry.inboundEmail ?? summary.inboundEmail,
                    status: summary.status === 'ANSWERED' ? summary.status : entry.status ?? summary.status,
                } : entry;
                const direction = directionLabel(item.received, item.inboundEmail, reply);
                return <article key={key} ref={selected ? selection : undefined} className="reserve-mail-entry"
                    aria-current={selected ? 'true' : undefined} aria-label={direction}>
                    <Subject direction={direction} value={selected ? summary?.subject ?? item.subject : item.subject}
                        back={selected ? back : null} />
                    <ThreadMessage entry={item} active={active} ownerId={ownerId} formatDate={formatDate} selected={selected}
                        selectedName={selected ? selectedName : undefined} onReply={onReply}
                        onTrash={onTrash} trashing={trashing} />
                </article>;
            })}
            {thread.isFetchPreviousPageError
                ? <DataState compact state="error" subject="메일 대화" error={thread.error}
                    onRetry={() => thread.fetchPreviousPage()} retrying={thread.isFetching} />
                : thread.hasPreviousPage && <UnderlinedTextButton disabled={thread.isFetching}
                    onClick={() => thread.fetchPreviousPage()}>다음 메일 더 보기</UnderlinedTextButton>}
        </section>
    </>;
}
