import { conversationFilters, isStoreReplyFilter } from './conversationFilters';
import localAiStatusQuery from './localAiStatusQuery';
import { hasAiHistory } from '../../utils/localAiHistory';
import useAuthStore from '../../store/useAuthStore';
import LocalAiAssistant from './LocalAiAssistant';
import useMessengerNavigationMotion from './useMessengerNavigationMotion';
import { useQuery } from '@tanstack/react-query';
import SupportReplyDraft from '../common/SupportReplyDraft';
import React, { useId, useLayoutEffect, useState, useEffect, useRef } from 'react';
import { ArrowLeftOutlined, CloseOutlined, DownOutlined, MessageOutlined } from '../common/icons';
import { Bone, Button, DataState, Tooltip } from '../common';
import { Link } from 'react-router-dom';
import IdentityBadges from '../common/IdentityBadges';
import IconTool from '../common/IconTool';
import ConversationListSkeleton from './ConversationListSkeleton';
import SegmentedControl from '../common/SegmentedControl';
import MessengerThreadSkeleton from './MessengerThreadSkeleton';
import MessengerListHeading from './MessengerListHeading';
import MessengerHome from './MessengerHome';
import MessengerSettings from './MessengerSettings';
import ChatIntro from './ChatIntro';
import ConversationRow from './MessengerConversationRow';
import MessengerAvatar from './MessengerAvatar';
import { getMessengerImageUrl } from './messengerImages';
import useImagePreview from '../../hooks/useImagePreview';
import useTouchTapGuard from '../../hooks/useTouchTapGuard';
import { SupportAvatar, SupportBadge } from './SupportIdentity';
import ChatBubbleList from './ChatBubbleList';
import ChatComposer from './ChatComposer';
import ChatReplyQuote from './ChatReplyQuote';
import useMessengerStore from '../../store/useMessengerStore';
import ChatModerationMenu from './ChatModerationMenu';
import ChatRetentionNotice from './ChatRetentionNotice';
import { matchesSelection, viewerRoleOf } from './messengerContentModel';
import { filesFromTransfer, hasFileTransfer } from '../../utils/chatAttachments';

const OWNER_REPLIES = [
    { label: '인사', text: '안녕하세요. 문의해주셔서 감사해요. 확인 후 안내해드릴게요.' },
    { label: '방문 정보 확인', text: '원하시는 방문 날짜와 시간, 인원을 알려주시면 확인 후 안내해드릴게요.' },
    { label: '확인 중', text: '문의하신 내용을 확인하고 있어요. 확인이 끝나면 이 대화에서 안내해드릴게요.' },
];

// PC 패널의 X는 Shell이 제공한다. 모바일 페이지는 내부 화면과 무관하게 같은 닫기 관문을 쓴다.
export function MessengerCloseButton({ surface, onClose }) {
    if (surface !== 'page' || !onClose) return null;
    return (
        <button type="button" className="reserve-chat-close reserve-messenger-shell-close"
            onClick={onClose} aria-label="메시지 닫기">
            <CloseOutlined />
        </button>
    );
}

export function MessengerHomeView({
    surface, isSettings, user, notificationControl, coverImageSrc, admin, onChoose, closeAction, navigation,
}) {
    const headingLevel = surface === 'page' ? 1 : 2;
    const screenRef = useRef(null);
    const memberId = user?.id;
    const sessionRevision = useAuthStore(state => state.sessionRevision);
    const settled = useAuthStore(state => state.isLoggedIn && !state.authRestoring && !state.isLoggingOut);
    const canCheckAssistant = settled && memberId != null && user?.role === 'ADMIN';
    const { data: status, error: statusError, isFetching: checkingStatus, refetch: refreshStatus } = useQuery({
        ...localAiStatusQuery(memberId, sessionRevision),
        enabled: canCheckAssistant,
    });
    useEffect(() => {
        if (isSettings && canCheckAssistant) void refreshStatus({ cancelRefetch: false });
    }, [isSettings, canCheckAssistant, refreshStatus]);
    const [assistantSession, setAssistantSession] = useState(null);
    const aiButton = useRef(null);
    const restoreAiFocus = useRef(false);
    const statusCode = statusError?.response?.status ?? statusError?.status;
    const denied = [401, 403, 404].includes(statusCode);
    const allowed = canCheckAssistant && !denied && (status?.pilot === true
        || (import.meta.env.DEV && (typeof status?.available === 'boolean' || Boolean(statusError))));
    const canSend = allowed && status?.available === true && !statusError;
    const localReadOnly = import.meta.env.DEV && canCheckAssistant && (statusCode === 404 || (allowed && status?.available === false));
    const showAssistant = !isSettings && (allowed || localReadOnly) && assistantSession === sessionRevision;
    const motion = useMessengerNavigationMotion(screenRef, sessionRevision, isSettings ? 'settings' : showAssistant ? 'assistant' : 'home');
    const { data: hasHistory } = useQuery({
        queryKey: ['local-ai-history-exists', memberId, sessionRevision],
        queryFn: () => hasAiHistory(memberId),
        enabled: allowed && !showAssistant && (status?.available === false || Boolean(statusError)),
        retry: false,
    });
    const assistantAvailable = Boolean(canSend || localReadOnly || (allowed && hasHistory));

    useLayoutEffect(() => {
        if (!showAssistant && restoreAiFocus.current) {
            restoreAiFocus.current = false;
            aiButton.current?.focus({ preventScroll: true });
        }
    }, [showAssistant]);

    return (
        <div ref={screenRef} className={`reserve-messenger reserve-messenger--${surface} is-home${showAssistant ? ' is-ai-thread' : ''}`}>
            {showAssistant ? <LocalAiAssistant key={`${memberId}:${sessionRevision}`} memberId={memberId} canSend={canSend}
                onOpenUnread={() => onChoose({ kind: 'unread' })}
                onPrepareReply={() => onChoose({ kind: 'reply' })}
                headingLevel={headingLevel} onBack={() => motion.navigate('back', () => {
                restoreAiFocus.current = true;
                setAssistantSession(null);
            })} /> : <>
                {closeAction}
                {isSettings ? <MessengerSettings user={user} notificationControl={notificationControl} headingLevel={headingLevel}
                    showAiPreferences={assistantAvailable} aiProviderName={canSend ? status.providerName : undefined}
                    aiCacheUsage={allowed && !statusError ? status?.cache : undefined} /> : <MessengerHome
                    headingLevel={headingLevel}
                    coverImageSrc={coverImageSrc}
                    admin={admin}
                    onChoose={onChoose}
                    onOpenAssistant={assistantAvailable ? () => motion.navigate('forward', () => setAssistantSession(sessionRevision)) : undefined}
                    checkingAssistant={canCheckAssistant && checkingStatus && !status && !statusError}
                    aiButtonRef={aiButton}
                />}
                {navigation}
            </>}
        </div>
    );
}

// 기존 데이터가 있으면 갱신 오류를 목록 위에 작게 표시한다.
function StaleListError({ query, rows, title }) {
    if (!query.isError || rows.length === 0) return null;
    return (
        <DataState state="error" kind="message"
            title={title}
            error={query.error}
            onRetry={query.refetch} retrying={query.isFetching} compact />
    );
}

function MoreButton({ query, more, children }) {
    if (!more) return null;
    return (
        <Button
            variant="ghost-sm-primary"
            size="sm"
            loading={query.isFetchingNextPage}
            onClick={() => query.fetchNextPage()}
            style={{ margin: '10px 18px' }}
        >
            {children}
        </Button>
    );
}

function ListRows({ query, coldError, rows, subject, emptyText, children }) {
    if (coldError) {
        return (
            <DataState state="error" kind="message" subject={subject} error={query.error}
                onRetry={query.refetch} retrying={query.isFetching} />
        );
    }
    if (query.isLoading) return <ConversationListSkeleton />;
    if (rows.length === 0) {
        return emptyText ? <DataState state="empty" kind="message" title={emptyText} /> : null;
    }
    return children;
}

function AdminInboxSection({ query, rows, more, showThread, selection, onChoose }) {
    return (
        <section className="reserve-messenger-support-section" aria-label="고객지원 문의">
            <StaleListError query={query} rows={rows}
                title="목록을 새로 불러오지 못했어요. 이전 내용을 보여드려요." />
            <ListRows query={query} coldError={query.isError && rows.length === 0} rows={rows} subject="고객 문의" emptyText="아직 고객 문의가 없어요.">
                {rows.map((row) => (
                    <ConversationRow
                        key={`admin-${row.roomId}`}
                        row={row}
                        selected={showThread && matchesSelection(row, selection)}
                        onSelect={() => onChoose({ kind: 'admin', roomId: row.roomId })}
                    />
                ))}
            </ListRows>
            <MoreButton query={query} more={more}>고객 문의 더 보기</MoreButton>
        </section>
    );
}

function CustomerSection({ query, rows, customerRows, more, showHidden, hasHiddenNotification, showThread, selection, onChoose, onVisibilityChange, onLeave }) {
    const title = customerRows.some(row => row.type === 'DIRECT') ? '내 대화' : '내 문의';
    return (
        <section aria-labelledby="reserve-my-conversations">
            <h2 id="reserve-my-conversations" className={`reserve-messenger-section-label${customerRows.length === 0 ? ' reserve-messenger-sr-only' : ''}`}>{title}</h2>
            <StaleListError query={query} rows={rows}
                title="목록을 새로 불러오지 못했어요. 이전 내용을 보여드려요." />
            <ListRows query={query} coldError={query.isError && rows.length === 0} rows={customerRows} subject="대화 목록"
                emptyText={showHidden ? hasHiddenNotification ? null : '숨긴 대화가 없어요.' : '아직 문의한 내역이 없어요.'}>
                {customerRows.map((row) => (
                    <ConversationRow
                        key={row.type === 'SUPPORT' ? 'support' : row.roomId}
                        row={row}
                        owner={false}
                        hidden={showHidden}
                        onVisibilityChange={onVisibilityChange}
                        onLeave={onLeave}
                        selected={showThread && matchesSelection(row, selection)}
                        onSelect={() => onChoose(row.type === 'SUPPORT'
                            ? { kind: 'support' }
                            : row.type === 'DIRECT' ? { kind: 'direct', roomId: row.roomId } : { kind: 'store', storeId: row.storeId })}
                    />
                ))}
            </ListRows>
            <MoreButton query={query} more={more}>대화 더 보기</MoreButton>
        </section>
    );
}

function OwnerInboxSection({ query, rows, more, showHidden, showThread, selection, onChoose, onVisibilityChange, onLeave, emptyText = '아직 손님 문의가 없어요.' }) {
    return (
        <section aria-labelledby="reserve-store-inbox">
            <h2 id="reserve-store-inbox" className="reserve-messenger-section-label">손님 문의</h2>
            <StaleListError query={query} rows={rows}
                title="목록을 새로 불러오지 못했어요. 이전 내용을 보여드려요." />
            <ListRows query={query} coldError={query.isError && rows.length === 0} rows={rows} subject="손님 문의" emptyText={emptyText}>
                {rows.map((row) => (
                    <ConversationRow
                        key={`owner-${row.roomId}`}
                        row={row}
                        owner
                        hidden={showHidden}
                        onVisibilityChange={onVisibilityChange}
                        onLeave={onLeave}
                        selected={showThread && matchesSelection(row, selection)}
                        onSelect={() => onChoose({ kind: 'owner', roomId: row.roomId })}
                    />
                ))}
            </ListRows>
            <MoreButton query={query} more={more}>문의 더 보기</MoreButton>
        </section>
    );
}

function matchingConversations(query, rows, unreadOnly, allRows = rows) {
    const visibleRows = unreadOnly ? rows.filter(row => row.unread > 0) : rows;
    // 일반 목록은 안 읽은 방을 먼저 보내므로 마지막이 읽은 방이면 더 조회할 필요가 없다.
    const more = query.hasNextPage && (!unreadOnly || allRows.at(-1)?.unread > 0);
    return { rows: visibleRows, more, hasSection: query.isLoading || query.isError || visibleRows.length > 0 || more };
}

function ConversationSections({ lists, canAdminSupport, canOwnStores, showHidden, notificationVisible, filter, rowProps }) {
    const { memberQuery, ownerQuery, adminQuery, memberRows, ownerRows, adminRows, customerRows } = lists;
    if (isStoreReplyFilter(filter)) {
        const emptyText = filter === 'AI_ANSWERED' ? 'AI가 답변한 문의가 없어요.' : '답변이 필요한 문의가 없어요.';
        return <OwnerInboxSection query={ownerQuery} rows={ownerRows} more={ownerQuery.hasNextPage}
            showHidden={showHidden} emptyText={emptyText} {...rowProps} />;
    }
    const unreadOnly = filter === 'unread';
    const member = matchingConversations(memberQuery, customerRows, unreadOnly, memberRows);
    const owner = matchingConversations(ownerQuery, ownerRows, unreadOnly);
    const admin = matchingConversations(adminQuery, adminRows, unreadOnly);
    const showMember = filter !== 'received' && (!unreadOnly || member.hasSection);
    const showAdmin = canAdminSupport && !showHidden && filter !== 'my' && (!unreadOnly || admin.hasSection);
    const showOwnerInbox = canOwnStores && filter !== 'my' && (filter === 'received' || owner.hasSection);
    if (unreadOnly && !showMember && !showAdmin && !showOwnerInbox && !notificationVisible) {
        return <DataState state="empty" kind="message" title="안 읽은 대화가 없어요." />;
    }
    return (
        <>
            {showAdmin && (
                <AdminInboxSection query={adminQuery} rows={admin.rows} more={admin.more} {...rowProps} />
            )}

            {showMember && <CustomerSection query={memberQuery} rows={memberRows} customerRows={member.rows} more={member.more}
                showHidden={showHidden} hasHiddenNotification={showHidden && notificationVisible} {...rowProps} />}

            {showOwnerInbox && (
                <OwnerInboxSection query={ownerQuery} rows={owner.rows} more={owner.more} showHidden={showHidden} {...rowProps} />
            )}
        </>
    );
}

export function ConversationListPanel({
    headingLevel, inert, lists, showHidden, onToggleHidden, onFindStore, canAdminSupport, canOwnStores, onCancelReplyChoice,
    canFilterStoreReplies, rowProps, notificationEntry, notificationVisible, navigation, filter, onFilterChange,
}) {
    const options = conversationFilters(canOwnStores || canAdminSupport, canFilterStoreReplies);
    return (
        <aside className="reserve-messenger-list" aria-label="대화 목록"
            inert={inert ? true : undefined}>
            <MessengerListHeading headingLevel={headingLevel}
                refreshing={lists.conversationListsFetching}
                onRefresh={lists.refreshConversationLists}
                showHidden={showHidden} onToggleHidden={onToggleHidden} onFindStore={onFindStore} />
            {!showHidden && <div className="reserve-messenger-list-filters">
                <SegmentedControl options={options} value={filter} onChange={onFilterChange} block={false} aria-label="대화 목록 필터" />
            </div>}

            <div className="reserve-messenger-list-scroll" aria-busy={lists.conversationListsLoading}>
                {onCancelReplyChoice && <div className="reserve-messenger-reply-picker">
                    <span role="status">답장할 대화를 선택해 주세요. 대화를 열면 읽음으로 표시돼요.</span>
                    <Button variant="ghost-sm" size="sm" onClick={onCancelReplyChoice}>취소</Button>
                </div>}
                {notificationEntry}
                {lists.allConversationListsFailed ? (
                    <DataState state="error" kind="message" subject="대화 목록" error={lists.allConversationListsError}
                        onRetry={lists.refreshConversationLists} retrying={lists.conversationListsFetching} />
                ) : (
                    <ConversationSections lists={lists} canAdminSupport={canAdminSupport}
                        canOwnStores={canOwnStores} showHidden={showHidden} filter={filter}
                        notificationVisible={notificationVisible} rowProps={rowProps} />
                )}
            </div>
            {navigation}
        </aside>
    );
}

function StoreThreadPhoto({ src }) {
    const { handlePreview, handleCancel, previewNode, previewOpen } = useImagePreview({ showImageLoading: true });
    const tap = useTouchTapGuard();
    const [failed, setFailed] = useState(null);
    if (failed === src) return <MessengerAvatar variant="store" className="reserve-messenger-thread-avatar" />;

    // 작은 사진은 Avatar에 맡기고 확대할 때만 같은 대표 사진 주소로 브라우저 캐시를 사용해요.
    return <>
        <button {...tap} type="button" className="reserve-profile-image-button reserve-messenger-store-photo"
            aria-label="가게 대표 사진 크게 보기" aria-haspopup="dialog" aria-expanded={previewOpen}
            onErrorCapture={event => {
                if (event.target.getAttribute('src') === src) setFailed(src);
            }}
            onClick={() => { if (!previewOpen) handlePreview({ url: src }); }}
            onKeyDown={event => {
                if (event.key !== 'Escape' || !previewOpen) return;
                event.stopPropagation();
                handleCancel();
            }}>
            <MessengerAvatar imageSrc={src} variant="store" className="reserve-messenger-thread-avatar" />
        </button>
        {previewNode}
    </>;
}

function ThreadAvatar({ selection, thread, selectedRow }) {
    if (selection.kind === 'support') return <SupportAvatar className="reserve-messenger-thread-avatar" />;
    if (selection.kind === 'admin' || selection.kind === 'owner' || selection.kind === 'direct') {
        return (
            <MessengerAvatar imageSrc={thread?.counterpartProfileImage ?? selectedRow?.counterpartProfileImage}
                variant="person" className="reserve-messenger-thread-avatar" />
        );
    }
    const src = getMessengerImageUrl(thread?.storeImageUrl);
    if (src) return <StoreThreadPhoto src={src} />;
    return <MessengerAvatar imageSrc={thread?.storeImageUrl || selectedRow?.storeImageUrl} variant="store" className="reserve-messenger-thread-avatar" />;
}

function ThreadMessages({ messages, thread, selection, history, onLoadOlder, onRetracted, emptyText, searchMessageId, onReply }) {
    return (
        <div>
            {history.hasMore && (
                <div className="reserve-messenger-history-action">
                    <Button
                        variant="ghost-sm-primary"
                        size="sm"
                        loading={history.loading}
                        onClick={onLoadOlder}
                    >
                        이전 메시지 보기
                    </Button>
                </div>
            )}
            <ChatBubbleList messages={messages} initialMessages={thread?.messages} thumbnailReadStartedAt={thread?.thumbnailReadStartedAt}
                mine={thread?.viewerRole || viewerRoleOf(selection)}
                searchMessageId={searchMessageId} onReply={onReply}
                roomId={thread?.roomId} onRetracted={onRetracted} emptyText={emptyText}
                reportRole={thread?.type === 'STORE' ? thread.viewerRole : undefined} />
        </div>
    );
}

function ThreadIntro({ store, userName, title, supportName, content, onAsk, disabled, draftKey }) {
    const draftLength = useMessengerStore(state => state.drafts[draftKey]?.length ?? 0);
    return <ChatIntro variant={store ? 'store' : 'support'} userName={userName} displayName={store ? title : supportName}
        notice={content.notice ?? undefined} greeting={content.greeting ?? undefined} items={content.items}
        onAsk={onAsk} disabled={disabled} draftLength={draftLength} />;
}

function ThreadBody({ loading, loadError, openError, onReload, intro, emptyText, messageProps }) {
    if (loading) {
        return <MessengerThreadSkeleton />;
    }
    if (loadError) {
        return (
            <DataState state="error" kind="message" error={openError?.error} title={openError?.title || '대화를 불러오지 못했어요.'}
                onRetry={onReload} />
        );
    }
    if (intro.show) {
        return <ThreadIntro {...intro} />;
    }
    return <ThreadMessages {...messageProps} emptyText={emptyText} />;
}

function OwnerReplies({ draft, sending, onInsert }) {
    const [open, setOpen] = useState(false);
    const contentId = useId();
    return (
        <div className={`reserve-messenger-replies${open ? ' is-open' : ''}`}>
            <button type="button" className="reserve-messenger-replies-toggle"
                aria-expanded={open} aria-controls={contentId} onClick={() => setOpen(value => !value)}>
                <span>답변 문구</span>
                <DownOutlined className="reserve-messenger-replies-chevron" aria-hidden="true" />
            </button>
            <div id={contentId} className="reserve-messenger-replies-content"
                aria-hidden={!open} inert={!open ? true : undefined}>
                <div className="reserve-messenger-replies-inner">
                    <p>직접 만든 안내 문구예요. 수정 후 보내기를 눌러주세요.</p>
                    <div className="reserve-messenger-replies-options">
                        {OWNER_REPLIES.map(reply => (
                            <Button
                                key={reply.label}
                                variant="ghost-sm"
                                size="sm"
                                disabled={sending || draft.length + reply.text.length + (draft ? 1 : 0) > 2000}
                                onClick={() => onInsert(draft ? `${draft}\n${reply.text}` : reply.text)}
                            >{reply.label}</Button>
                        ))}
                    </div>
                </div>
            </div>
        </div>
    );
}

function ThreadComposerArea({ closed, disabledMessage, showOwnerReplies, replyDraftTarget, messageReply, onCancelReply, draftKey, sending, onDraftChange, composerProps }) {
    const draft = useMessengerStore(state => closed ? '' : state.drafts[draftKey] ?? '');
    if (closed) {
        return (
            <output className="reserve-messenger-closed">
                {disabledMessage}
            </output>
        );
    }
    return (
        <div className="reserve-messenger-composer-wrap">
            {messageReply && <div className="reserve-chat-reply-draft">
                <ChatReplyQuote target={messageReply.target} draft />
                <IconTool label="답장 취소" icon={<CloseOutlined aria-hidden="true" />} onClick={onCancelReply} disabled={sending} />
            </div>}
            {replyDraftTarget && (
                <SupportReplyDraft key={`${draftKey}:${replyDraftTarget.messageId}`} path={replyDraftTarget.path}
                    messageId={replyDraftTarget.messageId} canInsert={!sending && !draft.trim()} onInsert={onDraftChange} />
            )}
            {showOwnerReplies && (
                <OwnerReplies draft={draft} sending={sending} onInsert={onDraftChange} />
            )}
            <ChatComposer value={draft} onChange={onDraftChange} sending={sending} {...composerProps} />
        </div>
    );
}

export function ThreadPanel({
    onAnimationEnd, onBack, returningToList, avatarProps, title, titlePath, onFollowTitle, threadKind, moderationProps,
    threadBodyRef, isSupport, bodyProps, composerAreaProps, retentionNoticeVisible = true, backLabel = '대화 목록으로 돌아가기', searchContext,
}) {
    const [fileOver, setFileOver] = useState(false);
    const { composerProps, closed, sending } = composerAreaProps;
    const canAttach = !closed && !sending && !composerProps.disabled && composerProps.imageEnabled
        && !composerProps.imageError && Boolean(composerProps.onStageFiles);
    const searchResult = Boolean(searchContext);
    useLayoutEffect(() => {
        const body = threadBodyRef.current;
        if (!body || searchResult || typeof ResizeObserver !== 'function') return undefined;
        let previousHeight = body.clientHeight;
        const observer = new ResizeObserver(() => {
            const height = body.clientHeight;
            if (height < previousHeight && body.scrollHeight - body.scrollTop <= previousHeight + 2) {
                body.scrollTop = body.scrollHeight;
            }
            previousHeight = height;
        });
        observer.observe(body);
        return () => observer.disconnect();
    }, [threadBodyRef, searchResult]);
    const dragOver = event => {
        if (!hasFileTransfer(event.dataTransfer)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = canAttach ? 'copy' : 'none';
        setFileOver(canAttach);
    };
    const dragLeave = event => {
        if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setFileOver(false);
    };
    const drop = event => {
        const selected = filesFromTransfer(event.dataTransfer);
        if (!selected.length && !hasFileTransfer(event.dataTransfer)) return;
        event.preventDefault();
        setFileOver(false);
        if (canAttach && selected.length) composerProps.onStageFiles(selected);
    };
    return (
        <section className="reserve-messenger-thread" aria-labelledby="reserve-messenger-thread-title"
            onAnimationEnd={onAnimationEnd} data-file-over={fileOver && canAttach || undefined}
            onDragOver={dragOver} onDragLeave={dragLeave} onDrop={drop}>
            <header className="reserve-messenger-thread-heading">
                <button
                    type="button"
                    className="reserve-messenger-mobile-back"
                    onClick={onBack}
                    disabled={returningToList}
                    aria-label={backLabel}
                >
                    <ArrowLeftOutlined />
                </button>
                <ThreadAvatar {...avatarProps} />
                <span className="reserve-messenger-thread-copy">
                    <strong className="reserve-messenger-badged-title">
                        {titlePath ? <Link id="reserve-messenger-thread-title" to={titlePath} className="reserve-messenger-title-text reserve-identity-link"
                            draggable={false} aria-description={avatarProps.thread?.type === 'STORE' && avatarProps.thread.viewerRole === 'MEMBER' ? '가게 상세로 이동'
                                : titlePath.startsWith('/profile/chat/') ? '대화 상대 프로필로 이동' : '공개 프로필로 이동'}
                            onClick={event => {
                                if (!onFollowTitle || event.defaultPrevented || event.button !== 0
                                    || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
                                event.preventDefault();
                                onFollowTitle(titlePath);
                            }}>{title}</Link> : <span id="reserve-messenger-thread-title" className="reserve-messenger-title-text">{title}</span>}
                        {isSupport ? <SupportBadge /> : <IdentityBadges
                            badges={(avatarProps.thread || avatarProps.selectedRow)?.counterpartBadges}
                            verifiedStore={(avatarProps.thread || avatarProps.selectedRow)?.verifiedBusiness} />}
                    </strong>
                    {!isSupport && <span>{threadKind}</span>}
                </span>
                <span className="reserve-messenger-thread-actions">
                    <ChatModerationMenu {...moderationProps} />
                </span>
            </header>

            {searchContext && <div className="reserve-messenger-search-context"><span>검색한 메시지</span>
                <Button variant="ghost-sm-primary" onClick={searchContext.onLatest}>최신 대화로 이동</Button></div>}
            <div ref={threadBodyRef} className={`reserve-messenger-thread-body${isSupport ? ' reserve-messenger-thread-body--support' : ''}`}>
                <ChatRetentionNotice visible={retentionNoticeVisible} />
                <ThreadBody {...bodyProps} />
            </div>

            <ThreadComposerArea {...composerAreaProps} />
        </section>
    );
}

export function ThreadPlaceholder() {
    return (
        <section className="reserve-messenger-thread reserve-messenger-thread-state" aria-label="대화 선택 안내">
            <MessageOutlined aria-hidden="true" />
            <span>왼쪽에서 확인할 대화를 선택하세요.</span>
        </section>
    );
}
