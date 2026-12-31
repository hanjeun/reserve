import { useCallback, useContext, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, useSyncExternalStore,
    type ComponentProps, type CSSProperties, type ReactNode } from 'react';
import { Typography, Divider } from 'antd';
import { useLocation, useNavigate } from 'react-router-dom';
import Pagination from '../common/Pagination';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { SendOutlined, InboxOutlined, ArrowLeftOutlined, FolderOutlined } from '../common/icons';
import { Button, DataState, FormTextArea, FormInput, FormField, FilterToolbar, SegmentedControl } from '../common';
import MailDraftModal from '../common/MailDraftModal';
import FieldRequirement from '../common/FieldRequirement';
import MailPhotoStrip from '../common/MailPhotoStrip';
import AnimatedContent from '../common/AnimatedContent';
import IconTool from '../common/IconTool';
import { MailFolderRow, MailPanelsSkeleton, MailRowsSkeleton, type MailFolder } from './MailboxSkeleton';
import { useMessage, useQueryParamsState } from '../../hooks';
import useMailDrafts from '../../hooks/useMailDrafts';
import { adminKeys } from '../../hooks/queryKeys';
import { isBlockingListReadError } from '../../hooks/liveUpdateQueries';
import { ADMIN_MAIL_QUERY_DEFAULTS } from '../../pages/admin/adminTabQuery';
import api from '../../api/axios';
import type { MailSummary } from '../../api/adminMail';
import { formatDate, formatFullDate } from '../../utils/mailDate';
import { PAGE_SIZE, MAIL_LIMIT_MESSAGE, mailErrorStatus, useMailData, useTrashMail, useInquiryReply } from './useMailbox';
import { versionedApiUrl } from '../../api/apiVersion';
import { previewMailDraft } from '../../services/mailService';
import { API_ENDPOINTS } from '../../constants';
import { breakpoints, colors, fontSize, fontWeight, radius } from '../../styles/tokens';
import { WorkspaceActivityContext } from '../layout/workspaceActivity';
import useComposeMail from './useComposeMail';
import MailThread from './MailThread';
import { draftPath } from '../../pages/drafts/draftWorkspace';
import { workspaceHandoff } from '../../utils/workspaceHandoff';

const { Text, Paragraph } = Typography;
const MAIL_TYPES = [
    { value: 'notice', label: '일반 안내', marketing: false },
    { value: 'marketing', label: '광고성 메일', marketing: true },
] as const;

type SearchProps = {
    folder: MailFolder;
    onFolderChange: (folder: MailFolder) => void;
    value: string;
    onSubmit: (term: string) => void;
    onReload: () => void;
    loading: boolean;
    initialLoading?: boolean;
    onCompose: () => void;
};
type MessageProps = { mail: MailSummary; received: boolean };
type MailItemProps = MessageProps & { isSelected: boolean; onClick: (item: MailSummary, button: HTMLButtonElement) => void };
type MailDetailProps = MessageProps & Pick<ComponentProps<typeof MailThread>, 'ownerId' | 'onReply' | 'onTrash' | 'trashing'>
    & { back: ReactNode };
type PaginationProps = { page: number; total: number; onChange: (page: number) => void; simple?: boolean };
type Selection = { folder: MailFolder; id: number };
type MailQuery = { page: string; search: string; mailFolder?: string };

const QUERY_DEFAULTS = { search: '', ...ADMIN_MAIL_QUERY_DEFAULTS.mailbox };
const INQUIRY_QUERY_DEFAULTS = { search: '', ...ADMIN_MAIL_QUERY_DEFAULTS.inquiries };
const QUERY_OPTIONS = { privateKeys: ['search'], normalize: false };
// 열 수가 바뀌는 순간에만 갱신해 좁은 화면에 두 열이 잠시 남지 않게 해요.
const mobileMailbox = () => window.innerWidth < breakpoints.tablet;
const subscribeWidth = (notify: () => void) => {
    window.addEventListener('resize', notify);
    return () => window.removeEventListener('resize', notify);
};

const SearchBar = ({ folder, onFolderChange, value, onSubmit, onReload, loading, initialLoading = false, onCompose }: SearchProps) => {
    return (
        <div className="reserve-mail-toolbar">
            <MailFolderRow control={SegmentedControl} folder={folder} onChange={onFolderChange}>
                {!initialLoading && <>
                    <IconTool label="메일 임시보관함" to={draftPath('mail')} icon={<FolderOutlined aria-hidden="true" />} />
                    <Button variant="primary" size="sm" onClick={onCompose}
                        style={{ height: 40, borderRadius: 20, paddingLeft: 20, paddingRight: 20, flexShrink: 0, gap: 6 }}>
                        <SendOutlined aria-hidden="true" /> 새 메일
                    </Button>
                </>}
            </MailFolderRow>
            <FilterToolbar search={{ value, onSubmit, placeholder: folder === 'received' ? '보낸 사람, 제목, 본문, 답변 검색' : '받는 사람, 제목, 본문 검색' }}
                onReload={onReload} loading={loading} initialLoading={initialLoading} style={{ marginBottom: 0 }} />
        </div>
    );
};

const MailItem = ({ mail, received, isSelected, onClick }: MailItemProps) => (
    <div className={`reserve-maillist-item${isSelected ? ' is-selected' : ''}`} style={styles.mailItem}>
        <button type="button" aria-current={isSelected ? 'true' : undefined} onClick={event => onClick(mail, event.currentTarget)}
            className="reserve-maillist-main" style={styles.mailItemMain}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 4 }}>
                <Text style={{ fontSize: fontSize.sm, fontWeight: fontWeight.medium, color: colors.text.primary, flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {received ? mail.memberEmail || mail.memberName : mail.toEmail}
                </Text>
                <Text style={styles.mailMeta}>
                    {formatDate(mail.mailInstant ?? (received ? mail.createdAt : mail.sentAt))}
                </Text>
            </div>
            <Text style={{ display: 'block', fontSize: fontSize.sm, marginTop: 2, fontWeight: fontWeight.medium, color: colors.text.secondary, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {(received ? mail.title : mail.subject) || '(제목 없음)'}
            </Text>
            <Text style={{ display: 'block', fontSize: fontSize.xs, color: colors.text.tertiary, marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {received ? [mail.statusDisplayName, mail.contentPreview ?? mail.content?.slice(0, 80)].filter(Boolean).join(' · ') : mail.bodyPreview || ''}
            </Text>
        </button>
    </div>
);

const MailPhotos = ({ id, received }: { id: number; received: boolean }) => {
    const active = useContext(WorkspaceActivityContext);
    const endpoint = received ? API_ENDPOINTS.INQUIRY.ADMIN_PHOTOS(id) : API_ENDPOINTS.MAIL.SENT_PHOTOS(id);
    const { data, error, refetch, isFetching } = useQuery({
        queryKey: adminKeys.mailPhotos(received, id), enabled: active,
        queryFn: ({ signal }) => api.get<unknown>(endpoint, { signal }),
    });
    if (error) return <DataState compact state="error" subject="첨부 사진" error={error} onRetry={refetch} retrying={isFetching} />;
    const base = (import.meta.env.VITE_API_BASE_URL || '') + versionedApiUrl(endpoint);
    const ids = Array.isArray(data) ? data.filter((id): id is number => Number.isSafeInteger(id) && id > 0) : [];
    return <MailPhotoStrip photos={ids.map(photoId => ({
        uid: String(photoId), url: base + '/' + photoId,
    }))} />;
};

const MailDetailContent = ({ mail, received, ownerId, onReply, onTrash, trashing, back }: MailDetailProps) => (
    <MailThread received={received} mailId={mail.id} ownerId={ownerId} formatDate={formatFullDate} mail={mail}
        selectedName={received ? mail.memberName : undefined} back={back}
        onReply={onReply} onTrash={onTrash} trashing={trashing}>
        {(received ? mail.content : mail.body) != null ? <LegacyMailContent mail={mail} received={received} /> : null}
    </MailThread>
);

const LegacyMailContent = ({ mail, received }: MessageProps) => (
    <>
        <Paragraph style={styles.body}>
            {(received ? mail.content : mail.body) || '(본문 없음)'}
        </Paragraph>
        <MailPhotos id={mail.id} received={received} />
        {received && mail.answer && <>
            <Divider style={{ margin: '16px 0' }} />
            <Text strong>답변</Text>
            <Paragraph style={styles.body}>
                {mail.answer}
            </Paragraph>
        </>}
    </>
);

const MailPagination = ({ page, total, onChange, simple = false }: PaginationProps) => {
    if (total <= PAGE_SIZE) return null;
    return (
        <div style={styles.paginationBar}>
            <Pagination
                current={page}
                pageSize={PAGE_SIZE}
                total={total}
                onChange={onChange}
                simple={simple}
                size="small"
                showSizeChanger={false}
                showQuickJumper={false}
            />
        </div>
    );
};

const MailboxTab = ({ siteInquiries = false }: { siteInquiries?: boolean }) => {
    const { message } = useMessage();
    const active = useContext(WorkspaceActivityContext);
    const location = useLocation();
    const navigate = useNavigate();
    const isMobile = useSyncExternalStore(subscribeWidth, mobileMailbox, () => false);
    const [params, setQuery] = useQueryParamsState<MailQuery>(
        siteInquiries ? INQUIRY_QUERY_DEFAULTS : QUERY_DEFAULTS, QUERY_OPTIONS);
    const { search } = params;
    const page = Number(params.page) || 1;
    const folder = !siteInquiries && params.mailFolder === 'sent' ? 'sent' : 'received';
    const received = folder === 'received';
    const subject = siteInquiries ? '문의' : received ? '받은 메일' : '보낸 메일';
    const [selection, setSelection] = useState<Selection | null>(() => {
        const target: { key: string; id: number } | undefined = workspaceHandoff(location)?.item;
        const expected = siteInquiries ? 'adminInquiries' : received ? 'receivedMail' : 'sentMail';
        return active && target?.key === expected ? { folder, id: target.id } : null;
    });
    const mailbox = useRef<HTMLDivElement>(null);
    const opener = useRef<HTMLButtonElement>(null);
    const listScroll = useRef<number | null>(null);
    const backButton = useRef<HTMLDivElement>(null);
    const restoreBackFocus = useRef(false);
    const attachBack = useCallback((element: HTMLDivElement | null) => {
        // 요약이 선택한 대화로 바뀔 때 목록 버튼에 남아 있던 포커스만 이어받아요.
        if (!element) restoreBackFocus.current = !!backButton.current?.contains(document.activeElement);
        else if (restoreBackFocus.current) element.querySelector('button')?.focus({ preventScroll: true });
        backButton.current = element;
    }, []);

    const mail = useMailData(received, page, search, siteInquiries);
    const client = useQueryClient();
    const refreshMail = () => {
        void client.invalidateQueries({ queryKey: adminKeys.mailThreads() });
        void mail.refetch();
    };
    const { ownerId, queryKey: draftKey } = useMailDrafts(false);
    const send = useComposeMail({ message, ownerId, draftKey,
        onSendError: error => message.error(mailErrorStatus(error) === 429 ? MAIL_LIMIT_MESSAGE : '메일 발송에 실패했어요.') });
    const mailType = MAIL_TYPES.find(type => type.marketing === send.composeForm.marketing);
    const resumeId = location.state?.mailDraftResume;
    const resume = useEffectEvent((id: string) => {
        const state = { ...location.state };
        delete state.mailDraftResume;
        navigate({ pathname: location.pathname, search: location.search, hash: location.hash }, { replace: true, state });
        void send.openDraft(id);
    });
    useEffect(() => {
        if (active && !received && ownerId != null && typeof resumeId === 'string') resume(resumeId);
    }, [active, received, ownerId, resumeId]);
    const reply = useInquiryReply(message);
    const selectedMail = !mail.isPlaceholderData && selection?.folder === folder ? mail.mails.find(item => item.id === selection.id) : null;
    const backToList = () => {
        setSelection(null);
        requestAnimationFrame(() => {
            if (!mailbox.current) return;
            if (isMobile && listScroll.current != null && window.scrollY !== listScroll.current) {
                window.scrollTo({ top: listScroll.current, behavior: 'instant' });
            }
            const target = opener.current?.isConnected ? opener.current
                : mailbox.current.querySelector<HTMLButtonElement>('.reserve-maillist-main') || mailbox.current.querySelector('button');
            target?.focus({ preventScroll: true });
        });
    };
    const trash = useTrashMail({ message, onTrashed: target => {
        if (target.received !== received) return;
        if (selectedMail?.id === target.id) backToList();
        if (page > 1 && mail.mails.length === 1 && mail.mails[0].id === target.id) setQuery({ page: String(page - 1) });
    } });
    const selectMail: MailItemProps['onClick'] = (item, button) => {
        opener.current = button;
        listScroll.current = isMobile ? window.scrollY : null;
        setSelection({ folder, id: item.id });
    };
    const handleFolderChange = (next: MailFolder) => {
        if (next === folder) return;
        setQuery({ mailFolder: next, page: '1', search: '' });
        setSelection(null);
    };
    const handleSearchChange = (search: string) => { setQuery({ search, page: '1' }); setSelection(null); };
    const handlePageChange = (p: number) => { setQuery({ page: String(p) }); setSelection(null); };
    const showSavedDraft = () => {
        send.resetCompose();
        navigate(draftPath('mail'));
    };

    const term = search.trim().toLowerCase();
    const isEmpty = mail.totalElements === 0 && !term;
    const showLoading = mail.loading || mail.isPlaceholderData;
    const showError = !showLoading && isBlockingListReadError(mail.error, mail.mails);
    const showEmpty = !showLoading && !showError && isEmpty;
    const showInitialSkeleton = showLoading && !mail.totalElements;
    const showPanels = !showInitialSkeleton && !showError && !showEmpty;
    const showMobDetail = showPanels && isMobile && !!selectedMail;
    const showMobList = showPanels && isMobile;
    const showDesktop = showPanels && !isMobile;
    useLayoutEffect(() => {
        if (!showMobDetail) return;
        const back = backButton.current;
        back?.querySelector('button')?.focus({ preventScroll: true });
        if (back && back.getBoundingClientRect().top < 96) {
            back.scrollIntoView?.({ block: 'start', behavior: 'instant' });
        }
    }, [showMobDetail]);
    const listItems = !mail.mails.length ? <DataState state="empty" kind="mail" title="검색 결과가 없어요." />
        : mail.mails.map(item => <MailItem key={item.id} mail={item} received={received}
            isSelected={item.id === selectedMail?.id} onClick={selectMail} />);
    const detail = selectedMail && (
        <AnimatedContent motionKey={`${folder}:${selectedMail.id}`} animateOnMount direction={isMobile ? 'right' : 'up'}>
            <MailDetailContent mail={selectedMail} received={received} ownerId={ownerId}
                back={isMobile && <div className="reserve-mail-back" ref={attachBack}><IconTool kind="navigation" label="목록으로"
                    icon={<ArrowLeftOutlined aria-hidden="true" />} onClick={backToList} /></div>}
                onReply={reply.setTarget} onTrash={trash.askAndTrash} trashing={trash.trashing} />
        </AnimatedContent>
    );
    const list = showLoading ? <MailRowsSkeleton /> : listItems;
    const listKey = `${folder}:${page}:${search}`;

    return (
        <div ref={mailbox}>
            {siteInquiries ? <FilterToolbar search={{ value: search, onSubmit: handleSearchChange, placeholder: '문의 내용 검색' }}
                onReload={refreshMail} loading={mail.loading || mail.isFetching} initialLoading={showInitialSkeleton} />
                : <SearchBar folder={folder} onFolderChange={handleFolderChange} value={search} onSubmit={handleSearchChange}
                onReload={refreshMail} loading={mail.loading || mail.isFetching}
                initialLoading={showInitialSkeleton} onCompose={send.startCompose} />}

            {mail.error && !showError && <DataState compact state="error" subject={`${subject} 갱신`}
                error={mail.error} onRetry={mail.refetch} retrying={mail.isFetching} />}
            {showInitialSkeleton && <MailPanelsSkeleton />}

            {showError && (
                <DataState state="error" kind="mail" subject={subject} error={mail.error}
                    onRetry={mail.refetch} retrying={mail.isFetching} />
            )}

            {showEmpty && (
                <div style={styles.emptyPanel}>
                    <DataState state="empty" kind="mail" title={siteInquiries ? '접수된 문의가 없어요.' : received ? '받은 메일이 없어요.' : '보낸 메일이 없어요.'} />
                </div>
            )}

            {showMobDetail && (
                <div style={styles.mobileDetail}>
                    {detail}
                </div>
            )}

            {showMobList && (
                <AnimatedContent hidden={showMobDetail} direction="left" motionKey={showMobDetail ? 'detail' : listKey}
                    ready={!showMobDetail && !showLoading} keepResultsHeight={mail.totalElements > PAGE_SIZE}>
                    <div className="reserve-mail-panels" aria-busy={showLoading}>{list}</div>
                    {/* 모바일은 폭이 좁아 simple 모드("1 / 5") — 번호 버튼을 다 깔면 줄바꿈이 난다. */}
                    <MailPagination page={page} total={mail.totalElements} onChange={handlePageChange} simple />
                </AnimatedContent>
            )}

            {showDesktop && (
                <div className="reserve-mail-panels">
                    <div className="reserve-mail-list-panel">
                        <AnimatedContent style={styles.scrollableList} motionKey={listKey} ready={!showLoading} aria-busy={showLoading}>
                            {list}
                        </AnimatedContent>
                        {/* 목록 패널 바닥에 고정 — flex:1 인 스크롤 영역 밖에 두어야 항상 보인다. */}
                        <MailPagination page={page} total={mail.totalElements} onChange={handlePageChange} />
                    </div>
                    <div className="reserve-mail-detail-panel">
                        {!selectedMail ? (
                            <div className="reserve-mail-empty-detail">
                                <InboxOutlined />
                                <Text style={{ fontSize: fontSize.base, color: colors.text.tertiary }}>{siteInquiries ? '문의를 선택해 주세요.' : '메일을 선택해 주세요.'}</Text>
                            </div>
                        ) : (
                            <div className="reserve-mail-detail-scroll">
                                {detail}
                            </div>
                        )}
                    </div>
                </div>
            )}
            <MailDraftModal allowDocuments title="문의 답변" open={Boolean(reply.target)} onClose={reply.close}
                navigationDirty={Boolean(reply.answer.trim())} sendText="답변 보내기" validate={reply.validateAnswer}
                onSend={reply.submit} sending={reply.sending}
                loadPreview={signal => previewMailDraft(API_ENDPOINTS.MAIL.PREVIEW, {
                    toEmail: reply.target?.memberEmail, subject: reply.target?.replySubject || reply.target?.title,
                    body: reply.answer.trim(), marketing: false,
                }, signal)}
                previewFields={[
                    { label: '받는 사람', value: reply.target?.memberEmail },
                    { label: '제목', value: reply.target?.replySubject || reply.target?.title },
                ]}>
                <FormField label="받는 사람"><Text>{reply.target?.memberEmail}</Text></FormField>
                <FormField label="답변" error={reply.errors.answer}>
                    <FormTextArea aria-label="답변" rows={8} value={reply.answer} maxLength={2000} showCount
                        onChange={event => { reply.setAnswer(event.target.value); reply.clearError('answer'); }} />
                </FormField>
            </MailDraftModal>

            <MailDraftModal allowDocuments title="새 메일 작성" open={send.composing} onClose={send.resetCompose}
                navigationDirty={send.navigationDirty} draftChanged={send.changed} initialPhotos={send.initialPhotos}
                onSaveDraft={ownerId == null ? undefined : send.saveDraft} onDraftSaved={showSavedDraft}
                validate={send.validateCompose} onSend={send.handleComposeSend} sending={send.composeSending}
                loadPreview={signal => previewMailDraft(API_ENDPOINTS.MAIL.PREVIEW, send.composeForm, signal)}
                previewFields={[
                    { label: '받는 사람', value: send.composeForm.toEmail.trim() },
                    { label: '제목', value: send.composeForm.subject },
                    { label: '메일 유형', value: mailType?.label },
                ]}>
                <FormField label="받는 사람" error={send.errors.toEmail}>
                    <FormInput aria-label="받는 사람" placeholder="example@email.com" value={send.composeForm.toEmail}
                        onChange={(e) => { send.setComposeForm(f => ({ ...f, toEmail: e.target.value })); send.clearError('toEmail'); }} />
                </FormField>
                <FormField label="제목" error={send.errors.subject}>
                    <FormInput aria-label="제목" placeholder="메일 제목" value={send.composeForm.subject}
                        onChange={(e) => { send.setComposeForm(f => ({ ...f, subject: e.target.value })); send.clearError('subject'); }} maxLength={500} showCount />
                </FormField>
                <FormField label={<><FieldRequirement required /> 메일 유형</>} error={send.errors.marketing}>
                    <SegmentedControl aria-label="메일 유형" options={MAIL_TYPES} value={mailType?.value}
                        disabled={send.composeSending} onChange={value => {
                            send.setComposeForm(form => ({ ...form, marketing: value === 'marketing' }));
                            send.clearError('marketing');
                        }} />
                    <Text style={{ fontSize: fontSize.xs, color: colors.text.tertiary, display: 'block', marginTop: 8 }}>
                        광고성 메일은 입력한 주소의 회원이 광고 메일 수신에 동의한 경우에만 발송돼요.
                    </Text>
                </FormField>
                <FormField label="내용" error={send.errors.body}>
                    <FormTextArea aria-label="내용" rows={8} placeholder="메일 내용을 입력하세요..." value={send.composeForm.body}
                        onChange={(e) => { send.setComposeForm(f => ({ ...f, body: e.target.value })); send.clearError('body'); }}
                        maxLength={5000} showCount />
                </FormField>
            </MailDraftModal>
        </div>
    );
};

const styles = {
    scrollableList: { flex: 1, overflowY: 'auto' },
    mailMeta: { fontSize: fontSize.xs, fontWeight: fontWeight.regular, color: colors.text.tertiary, flexShrink: 0 },
    emptyPanel:   { border: `1px solid ${colors.border.default}`, borderRadius: radius.lg, background: colors.background.paper },
    mobileDetail: { padding: '16px 0' },
    body:         { fontSize: fontSize.sm, color: colors.text.primary, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', lineHeight: 1.8, margin: 0 },
    // 행 껍데기. 배경·hover·선택 표시는 index.css 의 .reserve-maillist-item 이 갖는다 —
    // 인라인 style 로는 :hover 를 쓸 수 없어서 여기에 두면 눌리는 느낌이 안 난다.
    mailItem:     { display: 'flex', alignItems: 'stretch', borderBottom: `1px solid ${colors.border.light}` },
    // 목록의 읽기 영역은 좌우 16px으로 맞춘다. 삭제 버튼을 빼면 오른쪽만 4px인 여백은 필요 없다.
    mailItemMain: { flex: 1, minWidth: 0, textAlign: 'left', background: 'none', border: 'none', cursor: 'pointer', padding: '14px 16px' },
    // 데스크톱은 목록 패널 안쪽 바닥(위 경계선 있음), 모바일은 카드 바로 아래에 떨어져 놓인다.
    paginationBar: { display: 'flex', justifyContent: 'center', padding: '10px 8px', borderTop: `1px solid ${colors.border.light}` },
} satisfies Record<string, CSSProperties>;

export default MailboxTab;
