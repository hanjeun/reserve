import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import MessengerFooter from './MessengerFooter';
import AssistantRoomReply from './AssistantRoomReply';
import LocalAiAssistant from './LocalAiAssistant';
import useAiAccess from './useAiAccess';
import MessengerStoreSearch from './MessengerStoreSearch';
import useMessengerNavigationMotion from './useMessengerNavigationMotion';
import useMessengerSwipe from './useMessengerSwipe';
import useChatIntro, { chatIntroScope } from '../../hooks/useChatIntro';
import useMemberPlan from '../../hooks/useMemberPlan';
import { SUPPORT_LABEL, SupportIdentityContext, useSupportIdentity } from './messengerIdentity';
import ChatNotificationControl from './ChatNotificationControl';
import ReservationNotificationThread, { ReservationNotificationEntry } from './ReservationNotificationThread';
import ReservationNotificationShortcut from './ReservationNotificationShortcut';
import CollapsibleContent from '../common/CollapsibleContent';
import ConversationRowActions from './ConversationRowActions';
import { afterMessageRead, chatUnreadCounts } from './chatUnread';
import useChatImageDraft from '../../hooks/useChatImageDraft';
import { chatAttachmentKind } from '../../utils/chatAttachments';
import { invalidateChatImages } from '../../utils/chatImageCache';
import useChatThread from '../../hooks/useChatThread';
import { canReplyToMessage } from './chatReply';
import useChatNotifications from '../../hooks/useChatNotifications';
import useChatRetentionNotice from '../../hooks/useChatRetentionNotice';
import useNotificationConversationVisibility from '../../hooks/useNotificationConversationVisibility';
import { useMessage, useWindowWidth } from '../../hooks';
import { chatKeys } from '../../hooks/queryKeys';
import { chatService } from '../../services';
import useAuthStore from '../../store/useAuthStore';
import useMessengerStore, { messengerIdentityOf } from '../../store/useMessengerStore';
import { hasAdminAccess, hasOwnerAccess, USER_ROLES } from '../../constants/roles';
import { isStoreReplyFilter } from './conversationFilters';
import { API_ENDPOINTS } from '../../constants';
import { breakpoints } from '../../styles/tokens';
import { httpStatusOf } from '../../utils/listErrorMessage';
import { authorPath } from '../../utils/feed';
import { storeDetailPath } from '../../utils/storePublicAddress';
import {
    clearUnreadInInfiniteData,
    disabledMessageOf,
    footerViewOf,
    introVisibilityOf,
    matchesSelection,
    messengerLayoutOf,
    selectionForRoom,
    selectionKeyOf,
    supportFallback,
    threadCopyOf,
    useConversationLists,
    viewerRoleOf,
    withoutRoomHistory,
} from './messengerContentModel';
import {
    ConversationListPanel,
    MessengerCloseButton,
    MessengerHomeView,
    ThreadPanel,
    ThreadPlaceholder,
} from './MessengerContent.parts';

const POLL_THREAD_MS = 4000;
const THREAD_BACK_FALLBACK_MS = 320;
const hasUnreadReservationNotification = data => chatUnreadCounts(data).notifications > 0;
const EMPTY_HISTORY = { hasMore: false, nextBeforeId: null, loading: false };
const STORE_OPEN_FAILURE_TITLES = {
    400: '이 가게에는 문의를 시작할 수 없어요.',
    401: '로그인 상태를 확인한 뒤 다시 문의해주세요.',
    403: '가게 문의를 시작할 권한이 없어요.',
    404: '가게를 찾을 수 없어요.',
    409: '현재 문의를 받을 수 없는 가게예요.',
    410: '현재 문의를 받을 수 없는 가게예요.',
};

const MessengerContentBody = ({ surface = 'page', initialStoreId = null, initialSelection = null, coverImageSrc, onClose, onFollowTitle }) => {
    // 고객지원 표시 이름·사진(채팅 관리 설정) — 제목 계산보다 먼저 읽는다.
    const supportIdentity = useSupportIdentity();
    const navigate = useNavigate();
    const queryClient = useQueryClient();
    const { message } = useMessage();
    const user = useAuthStore((state) => state.user);
    const sessionIdentity = useMessengerStore((state) => state.sessionIdentity);
    const mutedRoomIds = useMessengerStore((state) => state.mutedRoomIds);
    const { hidden: notificationHidden, setHidden: setNotificationHidden } = useNotificationConversationVisibility(user?.id);
    const { visible: retentionNoticeVisible, dismiss: dismissRetentionNotice } = useChatRetentionNotice(user?.id, sessionIdentity);
    const storedSelection = useMessengerStore((state) => state.selection);
    const storedView = useMessengerStore((state) => state.view);
    const activeThread = useMessengerStore((state) => state.activeThread);
    const storeSearch = useMessengerStore((state) => state.storeSearch);
    const openStoreSearch = useMessengerStore((state) => state.openStoreSearch);
    const closeStoreSearch = useMessengerStore((state) => state.closeStoreSearch);
    const returnToStoreSearch = useMessengerStore((state) => state.returnToStoreSearch);
    const select = useMessengerStore((state) => state.select);
    const showHome = useMessengerStore((state) => state.showHome);
    const showConversations = useMessengerStore((state) => state.showConversations);
    const showSettings = useMessengerStore((state) => state.showSettings);
    const setDraft = useMessengerStore((state) => state.setDraft);
    const isWide = useWindowWidth() >= breakpoints.tablet;
    const canOwnStores = hasOwnerAccess(user?.role);
    const canAdminSupport = hasAdminAccess(user?.role);
    const canFilterStoreReplies = user?.role === USER_ROLES.BUSINESS;
    const [mobileThreadOpen, setMobileThreadOpen] = useState(false);
    const [notificationOpen, setNotificationOpen] = useState(false);
    const notificationEntryId = useId();
    const notificationEntryRef = useRef(null);
    const notificationShortcutRef = useRef(null);
    const notificationReturnFocusRef = useRef(null);
    const [returningToList, setReturningToList] = useState(false);
    // 목록 → 대화 열기 애니메이션. 뒤로가기(대화가 오른쪽으로 빠짐)의 반대 방향이다.
    const [openingThread, setOpeningThread] = useState(false);
    const [showHidden, setShowHidden] = useState(false);
    const [conversationFilter, setConversationFilter] = useState('all');
    const [replyChoice, setReplyChoice] = useState(null);
    const access = useAiAccess(user, storedView === 'settings' && !initialSelection && !initialStoreId);
    const [aiThread, setAiThread] = useState(null);
    const filter = showHidden || (conversationFilter === 'ai' && (!access.assistantAvailable || replyChoice)) || !canFilterStoreReplies && isStoreReplyFilter(conversationFilter) ? 'all' : conversationFilter;
    const { data: hasUnreadNotification } = useQuery({ queryKey: chatKeys.unread(), queryFn: chatService.getUnread, enabled: false,
        select: hasUnreadReservationNotification });
    const notificationVisible = showHidden === notificationHidden && (filter === 'all' || filter === 'unread' && hasUnreadNotification);
    const [storeOpenFailure, setStoreOpenFailure] = useState(null);
    const storeLoadRef = useRef(null);
    const searchFocusFrame = useRef(null);
    useEffect(() => () => cancelAnimationFrame(searchFocusFrame.current), []);
    const routeStoreId = Number(initialStoreId);
    const routeKind = initialSelection?.kind;
    const routeRoomId = initialSelection?.roomId;
    const selectedStoreId = initialSelection?.storeId;
    const routeSelection = useMemo(() => {
        if (routeKind === 'support') return { kind: 'support' };
        if (routeKind === 'direct' && Number.isSafeInteger(routeRoomId) && routeRoomId > 0) return { kind: 'direct', roomId: routeRoomId };
        if (routeKind === 'owner' && canOwnStores && Number.isSafeInteger(routeRoomId) && routeRoomId > 0) return { kind: 'owner', roomId: routeRoomId };
        if (routeKind === 'store' && Number.isSafeInteger(selectedStoreId) && selectedStoreId > 0) return { kind: 'store', storeId: selectedStoreId };
        return Number.isSafeInteger(routeStoreId) && routeStoreId > 0 ? { kind: 'store', storeId: routeStoreId } : null;
    }, [routeKind, routeRoomId, selectedStoreId, canOwnStores, routeStoreId]);
    const selection = routeSelection ?? storedSelection;
    const inRoute = routeSelection !== null;
    const isHome = storedView === 'home' && !inRoute;
    const isSettings = storedView === 'settings' && !inRoute;
    const isStoreSearch = Boolean(storeSearch?.visible) && !inRoute;
    const isAiThread = !inRoute && storedView === 'conversations' && !isStoreSearch && access.assistantAvailable
        && aiThread?.identity === sessionIdentity && aiThread?.revision === access.sessionRevision && Boolean(aiThread?.id);
    const isConversations = !isHome && !isSettings && !isStoreSearch && !isAiThread;
    const searchBackAvailable = !inRoute && storeSearch && !storeSearch.visible && (storeSearch.selectedThreadKey
        ? storeSearch.selectedThreadKey === selectionKeyOf(selection) : selection.kind === 'store' && storeSearch.selectedStoreId === selection.storeId);

    const replyState = isStoreReplyFilter(filter) ? filter : null;
    const lists = useConversationLists({ showHidden, canOwnStores, canAdminSupport, replyState });
    const { memberRows, ownerRows, adminRows, customerRows } = lists;
    const supportRow = memberRows.find((row) => row.type === 'SUPPORT') ?? supportFallback;
    const selectedRow = [...adminRows, supportRow, ...customerRows, ...ownerRows]
        .find((row) => matchesSelection(row, selection));
    const selectedUnreadRef = useRef(0);
    useEffect(() => {
        selectedUnreadRef.current = selectedRow?.unread ?? 0;
    }, [selectedRow?.unread]);

    const selectionKey = selectionKeyOf(selection);
    const [history, setHistory] = useState({
        key: selectionKey, hasMore: false, nextBeforeId: null, loading: false,
    });
    const mobileThreadVisible = isConversations && (mobileThreadOpen || inRoute);
    const showingNotifications = isConversations && notificationOpen && !inRoute && !activeThread;
    const showThread = !showingNotifications && isConversations && ((isWide && activeThread) || mobileThreadVisible);
    const screenKey = isAiThread ? 'ai' : isHome ? 'home' : isSettings ? 'settings' : isStoreSearch ? 'search' : showingNotifications ? 'notifications' : showThread ? selectionKey : 'conversations';
    const screenRef = useRef(null);
    const screenMotion = useMessengerNavigationMotion(screenRef, sessionIdentity, screenKey);
    useMessengerSwipe(screenRef, surface === 'page' && !isWide && !isStoreSearch && !showingNotifications
        && !openingThread && !returningToList, sessionIdentity, screenKey);
    const focusedMessageId = Number.isSafeInteger(selection.messageId) && selection.messageId > 0 ? selection.messageId : null;
    const threadKey = showThread ? selectionKey + (focusedMessageId ? ':message:' + focusedMessageId : '') : null;
    const choosingReply = replyChoice?.identity === sessionIdentity && !replyChoice?.key && !threadKey && canAdminSupport;
    const imageDraft = useChatImageDraft(selection.kind === 'direct' ? null : threadKey);
    const sendRef = useRef(null);
    const sendScope = `${sessionIdentity}:${threadKey}`;
    const replyInput = useRef(null);
    const [replyId, setReplyId] = useState(null);
    const [replyScope, setReplyScope] = useState(sendScope);
    if (replyScope !== sendScope) {
        setReplyScope(sendScope);
        setReplyId(null);
    }
    useLayoutEffect(() => () => {
        storeLoadRef.current = null;
        sendRef.current = null;
    }, [sessionIdentity, threadKey]);
    const readScopeRef = useRef(/** @type {{threadKey: string | null, identity: string, loading: boolean, roomId: number | null, viewerRole: string} | null} */ (null));
    const notificationTargetRef = useRef(null);
    const openNotifiedConversation = useCallback(roomId => {
        const target = notificationTargetRef.current;
        if (target?.roomId !== roomId
            || target.identity !== messengerIdentityOf(useAuthStore.getState())) return;
        window.focus();
        if (showThread && selectionKey === selectionKeyOf(target.selection)) return;
        screenMotion.navigate('forward', () => {
            if (target.identity !== messengerIdentityOf(useAuthStore.getState())) return;
            if (routeSelection) navigate('/messages', { replace: true });
            setNotificationOpen(false);
            select(target.selection);
            setMobileThreadOpen(true);
        });
    }, [navigate, routeSelection, select, showThread, selectionKey, screenMotion]);
    const notifications = useChatNotifications(openNotifiedConversation);
    const notify = notifications.notify;

    const load = useCallback(() => {
        if (focusedMessageId && Number.isSafeInteger(selection.roomId) && selection.roomId > 0)
            return chatService.getSearchContext(selection.roomId, focusedMessageId);
        if (selection.kind === 'admin') {
            return chatService.getAdminSupportRoom(selection.roomId).then(messages => ({
                roomId: selection.roomId,
                type: 'SUPPORT',
                title: selectedRow?.counterpartName || '회원 문의',
                counterpartName: selectedRow?.counterpartName || '회원',
                counterpartBadges: selectedRow?.counterpartBadges,
                counterpartProfileImage: selectedRow?.counterpartProfileImage ?? null,
                viewerRole: 'ADMIN',
                canSend: true,
                hasOlderMessages: false,
                nextBeforeId: null,
                messages: messages ?? [],
            }));
        }
        if (selection.kind === 'store') {
            const request = { identity: sessionIdentity, key: `store:${selection.storeId}` };
            storeLoadRef.current = request;
            return chatService.getStore(selection.storeId).catch(error => {
                if (storeLoadRef.current === request && useMessengerStore.getState().sessionIdentity === request.identity) {
                    setStoreOpenFailure({ scope: `${request.identity}:${request.key}`, error,
                        title: STORE_OPEN_FAILURE_TITLES[httpStatusOf(error)] });
                }
                throw error;
            });
        }
        if (selection.kind === 'owner') return chatService.getStoreInboxRoom(selection.roomId);
        if (selection.kind === 'direct') return chatService.openDirectRoom(selection.roomId);
        return chatService.getSupport();
    }, [selectedRow?.counterpartName, selectedRow?.counterpartProfileImage, selectedRow?.counterpartBadges, selection.kind, selection.roomId, selection.storeId, sessionIdentity, focusedMessageId]);
    const poll = useCallback(
        (roomId, afterId) => focusedMessageId ? Promise.resolve([]) : selection.kind === 'admin'
            ? chatService.pollAdminSupportRoom(roomId, afterId)
            : chatService.pollRoom(roomId, afterId),
        [selection.kind, focusedMessageId],
    );
    const sendFn = useCallback((_roomId, content, clientMessageId, file, config, replyToMessageId) => {
        if (selection.kind === 'direct' && !replyToMessageId)
            return chatService.sendDirect(selection.roomId, content, clientMessageId, config);
        if (file) {
            const sendAttachment = chatAttachmentKind(file) === 'document' ? chatService.sendFile : chatService.sendImage;
            return replyToMessageId ? sendAttachment(_roomId, file, content, clientMessageId, config, replyToMessageId)
                : sendAttachment(_roomId, file, content, clientMessageId, config);
        }
        if (replyToMessageId) {
            const role = readScopeRef.current?.viewerRole ?? viewerRoleOf(selection);
            return chatService.sendReply(_roomId, content, clientMessageId, replyToMessageId, role, config);
        }
        if (selection.kind === 'admin') {
            return chatService.sendAdminSupportRoom(selection.roomId, content, clientMessageId, config);
        }
        if (selection.kind === 'store') {
            return chatService.sendStore(selection.storeId, content, clientMessageId, config);
        }
        if (selection.kind === 'owner') {
            return chatService.sendStoreInbox(selection.roomId, content, clientMessageId, config);
        }
        return chatService.sendSupport(content, clientMessageId, config);
    }, [selection]);

    const clearUnreadCaches = useCallback((readCount = 0) => {
        queryClient.setQueryData(
            chatKeys.conversations(),
            (data) => clearUnreadInInfiniteData(data, selection),
        );
        queryClient.setQueryData(
            chatKeys.inbox(),
            (data) => clearUnreadInInfiniteData(data, selection),
        );
        queryClient.setQueryData(
            chatKeys.adminInbox(),
            (data) => clearUnreadInInfiniteData(data, selection),
        );
        if (readCount > 0) {
            queryClient.setQueryData(chatKeys.unread(), (count) => afterMessageRead(count, readCount));
        }
        void queryClient.invalidateQueries({ queryKey: chatKeys.conversations() });
        void queryClient.invalidateQueries({ queryKey: chatKeys.inbox() });
        void queryClient.invalidateQueries({ queryKey: chatKeys.adminInbox() });
        void queryClient.invalidateQueries({ queryKey: chatKeys.unread() });
    }, [queryClient, selection]);
    const onLoaded = useCallback((loadedThread) => {
        setHistory({
            key: selectionKey,
            hasMore: Boolean(loadedThread?.hasOlderMessages),
            nextBeforeId: loadedThread?.nextBeforeId ?? null,
            loading: false,
        });
        if (focusedMessageId) return;
        const readCount = selectedUnreadRef.current;
        selectedUnreadRef.current = 0;
        clearUnreadCaches(readCount);
    }, [clearUnreadCaches, selectionKey, focusedMessageId]);
    const onSent = useCallback(() => {
        void queryClient.invalidateQueries({ queryKey: chatKeys.conversations() });
        void queryClient.invalidateQueries({ queryKey: chatKeys.inbox() });
        void queryClient.invalidateQueries({ queryKey: chatKeys.adminInbox() });
        void queryClient.invalidateQueries({ queryKey: chatKeys.unread() });
    }, [queryClient]);
    const onMessageSent = useCallback(() => {
        dismissRetentionNotice();
        onSent();
    }, [dismissRetentionNotice, onSent]);
    const onError = useCallback((text) => message.error(text), [message]);
    const onPolled = useCallback((roomId, fresh, { caughtUp = true, readThroughId } = {}) => {
        if (focusedMessageId) return false;
        const readScope = readScopeRef.current;
        if (!readScope || readScope.threadKey !== threadKey || readScope.loading || readScope.roomId !== roomId
            || readScope.identity !== messengerIdentityOf(useAuthStore.getState())) return;
        const { viewerRole } = readScope;
        if (isWide && notify({ roomId, messages: fresh, viewerRole })) {
            // OS에는 고정 익명 문구만 보내고, 클릭 대상은 현재 로그인 세션의 메모리에만 둔다.
            notificationTargetRef.current = {
                roomId, selection, identity: messengerIdentityOf(useAuthStore.getState()),
            };
        }
        if (!caughtUp || document.visibilityState !== 'visible' || !document.hasFocus()) return false;
        const markRead = viewerRole === 'ADMIN'
            ? chatService.markAdminSupportRead(roomId, readThroughId)
            : chatService.markRead(roomId, viewerRole, readThroughId);
        return markRead
            .then(() => {
                if (readScopeRef.current !== readScope || readScope.identity !== messengerIdentityOf(useAuthStore.getState())) return true;
                // 수신 커서 뒤에 도착한 메시지가 남을 수 있어 서버의 배지를 다시 조회한다.
                onSent();
                return true;
            })
            .catch(() => false); // 현재 수신 커서를 보관해 다음 성공 조회에서 다시 읽음 처리한다.
    }, [isWide, notify, onSent, selection, threadKey, focusedMessageId]);

    const {
        messages, thread, loading, loadError, sending, sendAttachments, reload, forgetHistory, captureHistory, prepend, cancelSend, updateMessage,
    } = useChatThread({
        threadKey,
        myRole: viewerRoleOf(selection),
        load,
        poll,
        pollChanges: chatService.pollRetractions,
        cancellable: true,
        send: sendFn,
        onLoaded,
        onSent: onMessageSent,
        onChanged: onSent,
        onPolled,
        onError,
        pollMs: POLL_THREAD_MS,
    });
    useLayoutEffect(() => {
        const readScope = { threadKey, identity: sessionIdentity, loading, roomId: thread?.roomId ?? null,
            viewerRole: thread?.viewerRole ?? viewerRoleOf(selection) };
        readScopeRef.current = readScope;
        return () => { if (readScopeRef.current === readScope) readScopeRef.current = null; };
    }, [threadKey, sessionIdentity, loading, thread?.roomId, thread?.viewerRole, selection]);
    const handleModerationChanged = useCallback(() => {
        reload();
        void queryClient.invalidateQueries({ queryKey: chatKeys.conversations() });
        void queryClient.invalidateQueries({ queryKey: chatKeys.inbox() });
    }, [queryClient, reload]);

    const threadBodyRef = useRef(null);
    const historyScrollRef = useRef(null);
    const focusedScrollRef = useRef(null);
    const historyScopeRef = useRef(/** @type {{threadKey: string | null, roomId: number | null} | null} */ (null));
    useLayoutEffect(() => {
        // 같은 방으로 돌아와도 이전 과거 조회·스크롤 상태는 재사용하지 않는다.
        const scope = { threadKey, roomId: thread?.roomId ?? null };
        historyScopeRef.current = scope;
        historyScrollRef.current = null;
        focusedScrollRef.current = null;
        return () => {
            if (historyScopeRef.current === scope) historyScopeRef.current = null;
        };
    }, [threadKey, thread?.roomId]);
    useLayoutEffect(() => {
        const preserved = historyScrollRef.current;
        const body = threadBodyRef.current;
        if (preserved && body) {
            body.scrollTop = preserved.top + (body.scrollHeight - preserved.height);
            historyScrollRef.current = null;
            return;
        }
        // scrollIntoView는 전환 중 바깥 페이지/패널까지 움직인다. 본문만 스크롤한다.
        if (focusedMessageId) {
            const target = body?.querySelector('[data-message-id="' + focusedMessageId + '"]');
            if (showThread && target && focusedScrollRef.current !== threadKey) {
                body.scrollTop += target.getBoundingClientRect().top - body.getBoundingClientRect().top - body.clientHeight / 2 + target.clientHeight / 2;
                focusedScrollRef.current = threadKey;
            }
            return;
        }
        if (showThread && body) body.scrollTop = body.scrollHeight;
    }, [messages, showThread, focusedMessageId, threadKey]);

    const currentHistory = history.key === selectionKey ? history : EMPTY_HISTORY;
    const hasClearableHistory = currentHistory.hasMore || messages.some(item => !item.hidden && !item.pending);
    const loadOlderMessages = async () => {
        if (!thread?.roomId || !currentHistory.nextBeforeId || currentHistory.loading) return;
        const scope = historyScopeRef.current;
        if (!scope || scope.threadKey !== threadKey || scope.roomId !== thread.roomId) return;
        setHistory((state) => ({ ...state, loading: true }));
        try {
            // 조회 중 취소가 도착한 원문은 버리고 같은 페이지를 한 번만 다시 받는다.
            for (let attempt = 0; attempt < 2; attempt += 1) {
                const snapshot = captureHistory();
                if (!snapshot) return;
                const result = await chatService.getHistory(
                    scope.roomId, currentHistory.nextBeforeId, 50);
                if (historyScopeRef.current !== scope) return;
                const body = threadBodyRef.current;
                const position = body ? { height: body.scrollHeight, top: body.scrollTop } : null;
                if (!prepend(result?.messages ?? [], snapshot)) continue;
                historyScrollRef.current = result?.messages?.length ? position : null;
                setHistory({
                    key: selectionKey,
                    hasMore: Boolean(result?.hasMore),
                    nextBeforeId: result?.nextBeforeId ?? null,
                    loading: false,
                });
                return;
            }
        } catch {
            if (historyScopeRef.current !== scope) return;
            historyScrollRef.current = null;
            message.error('이전 메시지를 불러오지 못했어요.');
        } finally {
            if (historyScopeRef.current === scope) {
                setHistory((state) => state.loading ? { ...state, loading: false } : state);
            }
        }
    };

    const choose = (next, { fromStoreSearch = false, fromHome = false } = {}) => {
        if (returningToList || openingThread) return;
        setReplyChoice(choosingReply && !fromHome && !fromStoreSearch
            ? { identity: sessionIdentity, key: selectionKeyOf(next) } : null);
        if (routeSelection) navigate('/messages', { replace: true });
        setNotificationOpen(false);
        select(next, { fromStoreSearch });
        setMobileThreadOpen(true);
        // 한 화면에 목록·대화가 같이 보이는 넓은 메시지 페이지는 자리만 바뀌므로 애니메이션이 없다.
        if (!fromHome && !(surface === 'page' && isWide)) setOpeningThread(true);
    };
    const openReservationNotifications = event => {
        if (showingNotifications || returningToList || openingThread) return;
        setReplyChoice(null);
        notificationReturnFocusRef.current = event?.currentTarget;
        const open = () => {
            if (routeSelection) navigate('/messages', { replace: true });
            showConversations();
            setNotificationOpen(true);
            setMobileThreadOpen(true);
            if (isConversations && !(surface === 'page' && isWide)) setOpeningThread(true);
        };
        if (isConversations) open();
        else screenMotion.navigate('forward', open);
    };
    const leaveMessageContext = () => {
        const next = { ...selection };
        delete next.messageId;
        screenMotion.navigate('forward', () => select(next, { fromStoreSearch: Boolean(searchBackAvailable) }));
    };
    const finishConversationList = useCallback(() => {
        setReplyChoice(null);
        if (routeSelection) navigate('/messages', { replace: true });
        if (searchBackAvailable) returnToStoreSearch();
        else showConversations();
        if (showingNotifications) {
            setNotificationOpen(false);
            cancelAnimationFrame(searchFocusFrame.current);
            searchFocusFrame.current = requestAnimationFrame(() => {
                const opener = notificationReturnFocusRef.current;
                if (opener?.isConnected) opener.focus();
                else if (opener?.classList.contains('reserve-messenger-row') && notificationEntryRef.current) notificationEntryRef.current.focus();
                else notificationShortcutRef.current?.querySelector('button')?.focus();
            });
        }
        setMobileThreadOpen(false);
        setReturningToList(false);
    }, [navigate, routeSelection, showConversations, searchBackAvailable, returnToStoreSearch, showingNotifications]);
    const refreshConversationLists = () => {
        void queryClient.invalidateQueries({ queryKey: chatKeys.conversations() });
        void queryClient.invalidateQueries({ queryKey: chatKeys.inbox() });
        void queryClient.invalidateQueries({ queryKey: chatKeys.unread() });
    };
    const handleVisibilityChanged = () => {
        refreshConversationLists();
        finishConversationList();
    };
    const changeRowVisibility = async (row, hidden) => {
        const identity = messengerIdentityOf(useAuthStore.getState());
        if (identity !== sessionIdentity || !['MEMBER', 'OWNER'].includes(row.viewerRole)) return;
        await chatService.setHidden(row.roomId, row.viewerRole, hidden);
        if (identity !== messengerIdentityOf(useAuthStore.getState())) return;
        refreshConversationLists();
        if (showThread && matchesSelection(row, selection)) finishConversationList();
        message.success(hidden ? '대화를 숨겼어요. 숨긴 대화에서 다시 볼 수 있어요.' : '대화를 복원했어요.');
    };
    const removeHistory = async (row, leave) => {
        const identity = messengerIdentityOf(useAuthStore.getState());
        if (identity !== sessionIdentity || !row.roomId || !['MEMBER', 'OWNER'].includes(row.viewerRole)) return;
        const scope = readScopeRef.current;
        const active = scope?.roomId === row.roomId && scope.viewerRole === row.viewerRole;
        if (!leave && (!active || scope.loading || !hasClearableHistory)) return;
        if (leave) await chatService.leave(row.roomId, row.viewerRole);
        else await chatService.clearMessages(row.roomId, row.viewerRole);
        if (identity !== messengerIdentityOf(useAuthStore.getState())) return;
        const queryKey = row.type === 'STORE' && row.viewerRole === 'OWNER' ? chatKeys.inbox() : chatKeys.conversations();
        const searchKey = ['chat', 'search', identity];
        await Promise.all([queryClient.cancelQueries({ queryKey }), queryClient.cancelQueries({ queryKey: searchKey })]);
        if (identity !== messengerIdentityOf(useAuthStore.getState())) return;
        queryClient.setQueriesData({ queryKey }, data => withoutRoomHistory(data, row.roomId, leave));
        queryClient.setQueriesData({ queryKey: searchKey }, data => data ? {
            ...data,
            conversations: data.conversations?.filter(item => item.roomId !== row.roomId),
            messages: data.messages?.filter(item => item.roomId !== row.roomId),
        } : data);
        void queryClient.invalidateQueries({ queryKey: searchKey });
        if (leave) setDraft(selectionKeyOf(selectionForRoom(row)), '', identity);
        if (active) invalidateChatImages(messages.map(item => item.id));
        if (active && readScopeRef.current === scope) {
            setReplyId(null);
            setHistory({ key: selectionKey, ...EMPTY_HISTORY });
            forgetHistory();
            if (leave) {
                imageDraft.clear();
                finishConversationList();
            } else if (focusedMessageId) leaveMessageContext();
            else reload();
        }
        refreshConversationLists();
        message.success(leave ? '채팅방에서 나갔어요.' : '대화 내용을 삭제했어요.');
    };
    const leaveRow = row => removeHistory(row, true);
    const changeNotificationVisibility = hidden => {
        setNotificationHidden(hidden);
        message.success(hidden ? '알림 대화를 숨겼어요.' : '알림 대화를 다시 표시했어요.');
    };
    const toggleNotificationRow = () => {
        if (showHidden) setShowHidden(false);
        if (notificationHidden) setConversationFilter('all');
        setNotificationHidden(!notificationHidden);
    };
    const showConversationList = () => {
        if (returningToList || openingThread) return;
        setReturningToList(true);
    };
    useEffect(() => {
        if (!openingThread) return undefined;
        const timer = setTimeout(() => setOpeningThread(false), THREAD_BACK_FALLBACK_MS);
        return () => clearTimeout(timer);
    }, [openingThread]);
    // animationend가 생략되는 백그라운드 탭·스타일 재계산에서도 목록 전환을 끝낸다.
    useEffect(() => {
        if (!returningToList) return undefined;
        const timer = setTimeout(finishConversationList, THREAD_BACK_FALLBACK_MS);
        return () => clearTimeout(timer);
    }, [finishConversationList, returningToList]);
    const repliesSupported = selection.kind === 'admin' ? selectedRow?.messageRepliesEnabled === true : thread?.messageRepliesEnabled === true;
    const replyEnabled = repliesSupported && thread?.canSend === true && !focusedMessageId && !loading && !loadError;
    const selectedReply = replyId == null ? null : messages.find(item => item.id === replyId);
    const beginReply = useCallback(id => {
        if (!replyEnabled || sending || !canReplyToMessage(messages.find(item => item.id === id))) return;
        setReplyId(id);
        replyInput.current?.focus({ preventScroll: true });
    }, [messages, replyEnabled, sending]);
    const handleSend = async () => {
        const { drafts, sessionIdentity: identity } = useMessengerStore.getState();
        if (identity !== sessionIdentity) return;
        const text = (drafts[selectionKey] ?? '').trim();
        const files = imageDraft.files;
        if ((!text && !files.length) || sending || sendRef.current?.scope === sendScope || thread?.canSend === false) return;
        if (replyId != null && (!replyEnabled || !canReplyToMessage(selectedReply))) {
            message.warning('답장할 메시지를 확인할 수 없어요. 답장을 취소한 뒤 다시 보내주세요.');
            return;
        }
        const request = { scope: sendScope };
        sendRef.current = request;
        setDraft(selectionKey, '', identity);
        imageDraft.clear();
        try {
            const confirmed = await sendAttachments(text, files, undefined, replyId ?? undefined);
            const current = useMessengerStore.getState();
            if (confirmed === null || sendRef.current !== request || current.sessionIdentity !== identity) return;
            if (confirmed > 0) setReplyId(value => value === replyId ? null : value);
            if (confirmed < files.length) imageDraft.restore(files.slice(confirmed));
            if (confirmed === 0 && !current.drafts[selectionKey]) setDraft(selectionKey, text, identity);
        } finally {
            if (sendRef.current === request) sendRef.current = null;
        }
    };

    const hideDirectIdentity = selection.kind === 'direct' && (!thread || loadError);
    const headingThread = hideDirectIdentity ? null : thread;
    const headingRow = hideDirectIdentity ? null : selectedRow;
    const { title, threadKind, emptyText } = threadCopyOf({
        selection, thread: headingThread, selectedRow: headingRow, supportName: supportIdentity.name,
    });
    const lastMessage = messages.at(-1);
    const pendingReply = !loading && !loadError && !focusedMessageId && Number.isSafeInteger(lastMessage?.id)
        && lastMessage?.senderRole === 'MEMBER' && !lastMessage.hidden && !lastMessage.retracted && !lastMessage.expired
        && Boolean(lastMessage.content?.trim());
    const storeDraftCandidate = showThread && pendingReply && selection.kind === 'owner' && thread?.viewerRole === 'OWNER'
        && thread.canSend === true && user?.role === USER_ROLES.BUSINESS && !lastMessage.imageUrl && !lastMessage.fileUrl;
    const { data: plan } = useMemberPlan(storeDraftCandidate);
    const replyDraftPath = pendingReply && canAdminSupport && selection.kind === 'admin'
        ? API_ENDPOINTS.CHAT.ADMIN_REPLY_DRAFT(selection.roomId)
        : storeDraftCandidate && plan?.business && plan.pro ? API_ENDPOINTS.CHAT.STORE_REPLY_DRAFT(selection.roomId) : null;
    const replyDraftTarget = replyDraftPath ? { path: replyDraftPath, messageId: lastMessage.id } : null;
    // 고객지원·가게 문의의 첫 안내는 해당 관리 설정을 사용한다.
    const introScope = chatIntroScope(selection);
    const { intro } = useChatIntro(introScope, { enabled: Boolean(introScope) });
    const { showIntro, showStoreIntro } = introVisibilityOf({
        selection, thread, messageCount: messages.length, hasMoreHistory: currentHistory.hasMore,
    });
    // 답변이 없는 질문(관리자가 설정하기 전 기본 질문)만 입력칸에 채운다. 답변이 있으면 ChatIntro 가 바로 보여준다.
    const chooseIntroQuestion = (question) => {
        const state = useMessengerStore.getState();
        if (state.sessionIdentity !== sessionIdentity) return;
        const current = state.drafts[selectionKey] ?? '';
        const next = current ? `${current}\n${question}` : question;
        if (!showIntro || sending || next.length > 2000) return;
        setDraft(selectionKey, next, state.sessionIdentity);
    };
    const changeDraft = value => setDraft(selectionKey, value, sessionIdentity);

    const findStore = () => {
        setReplyChoice(null);
        if (openingThread || returningToList) return;
        screenMotion.navigate('forward', () => {
            if (routeSelection) navigate('/messages', { replace: true });
            setNotificationOpen(false);
            setMobileThreadOpen(false);
            openStoreSearch();
        }, false);
    };
    const closeSearch = () => {
        const origin = storeSearch?.origin;
        closeStoreSearch();
        cancelAnimationFrame(searchFocusFrame.current);
        searchFocusFrame.current = requestAnimationFrame(() => {
            const state = useMessengerStore.getState();
            if (state.sessionIdentity !== sessionIdentity || state.storeSearch?.visible || state.view !== origin) return;
            screenMotion.enter('back');
            const selector = origin === 'home' ? '.reserve-messenger-footer [aria-label="홈"]' : '.reserve-messenger-list-actions [aria-label="채팅 검색"]';
            document.querySelector(selector)?.focus();
        });
    };

    const screenFocusTab = view => {
        cancelAnimationFrame(searchFocusFrame.current);
        searchFocusFrame.current = requestAnimationFrame(() => {
            if (useMessengerStore.getState().view === view && useMessengerStore.getState().sessionIdentity === sessionIdentity) {
                screenRef.current?.querySelector('.reserve-messenger-footer [aria-current="page"]')?.focus({ preventScroll: true });
            }
        });
    };
    const handleFooterChange = value => {
        if (value === screenKey) return;
        setReplyChoice(null);
        const direction = value === 'home' || isSettings || isStoreSearch ? 'back' : 'forward';
        screenMotion.navigate(direction, () => {
            if (routeSelection) navigate('/messages', { replace: true });
            setNotificationOpen(false);
            setMobileThreadOpen(false);
            if (value === 'home') showHome();
            else if (value === 'settings') showSettings();
            else showConversations();
            screenFocusTab(value);
        });
    };
    const navigation = (
        <MessengerFooter view={footerViewOf(isHome, isSettings)} disabled={openingThread || returningToList}
            onChange={handleFooterChange} />
    );
    const closeAction = ({ toggleRow = false, showNotification = true } = {}) => <>
        {showNotification && <ReservationNotificationShortcut buttonRef={notificationShortcutRef} active={showingNotifications}
            disabled={returningToList || openingThread} onSelect={toggleRow ? toggleNotificationRow : openReservationNotifications}
            hidden={toggleRow ? notificationHidden : undefined} controls={toggleRow ? notificationEntryId : undefined} pollUnread={surface === 'page'} />}
        <MessengerCloseButton surface={surface} onClose={onClose} />
    </>;
    const headingLevel = surface === 'page' ? 1 : 2;

    const searchPanel = (inert = false, searchNavigation) => <MessengerStoreSearch search={storeSearch} memberId={user?.id}
        headingLevel={headingLevel} inert={inert} navigation={searchNavigation} onBack={closeSearch}
        onChoose={next => choose(next, { fromStoreSearch: true })} />;

    if (isStoreSearch) {
        return <div ref={screenRef} className={`reserve-messenger reserve-messenger--${surface} is-store-search`}>
            {closeAction()}{searchPanel()}{navigation}
        </div>;
    }

    if (isAiThread) {
        const leave = (next = null) => screenMotion.navigate(next ? 'forward' : 'back', () => {
            setAiThread(null);
            if (next) {
                setShowHidden(false);
                setReplyChoice(next === 'reply' ? { identity: sessionIdentity } : null);
                setConversationFilter(next === 'unread' ? 'unread' : 'all');
                setNotificationOpen(false);
                setMobileThreadOpen(false);
                showConversations();
            }
            screenFocusTab('conversations');
        });
        return <div ref={screenRef} className={`reserve-messenger reserve-messenger--${surface} is-home is-ai-thread`}>
            <LocalAiAssistant key={aiThread.id} memberId={access.memberId} threadId={aiThread.id} canSend={access.canSend}
                localModel={import.meta.env.DEV && !access.status?.pilot ? access.status?.localModel : undefined}
                localAutomation={import.meta.env.DEV && access.status?.localAutomation === true && !access.status.pilot}
                backLabel="대화 목록으로 돌아가기" onBack={() => leave()} headingLevel={headingLevel}
                onOpenUnread={() => leave('unread')} onPrepareReply={access.admin ? () => leave('reply') : undefined} />
        </div>;
    }
    if (isHome || isSettings) {
        const notificationControl = isWide ? (
            <ChatNotificationControl state={notifications.state} onEnable={notifications.enable} onDisable={notifications.disable} />
        ) : null;
        const chooseFromHome = (next) => screenMotion.navigate('forward', () => {
            if (next.kind === 'admin-inbox' || next.kind === 'unread' || next.kind === 'reply' || next.kind === 'history') {
                setReplyChoice(next.kind === 'reply' && canAdminSupport ? { identity: sessionIdentity } : null);
                if (next.kind !== 'admin-inbox') {
                    setShowHidden(false);
                    setConversationFilter(next.kind === 'unread' ? 'unread' : 'all');
                    setNotificationOpen(false);
                }
                showConversations();
                setMobileThreadOpen(false);
                screenFocusTab('conversations');
                return;
            }
            choose(next, { fromHome: true });
        });
        return (
            <MessengerHomeView access={access} surface={surface} isSettings={isSettings} user={user} motion={screenMotion} screenRef={screenRef}
                notificationControl={notificationControl} coverImageSrc={coverImageSrc}
                admin={canAdminSupport} onChoose={chooseFromHome}
                closeAction={closeAction({ showNotification: !isHome })} navigation={navigation} />
        );
    }

    const layout = messengerLayoutOf({
        surface, isWide, showThread: showThread || showingNotifications, mobileThreadVisible, returningToList, openingThread,
    });
    const handleThreadAnimationEnd = event => {
        if (event.target !== event.currentTarget) return;
        if (returningToList) finishConversationList();
        else if (openingThread) setOpeningThread(false);
    };
    const roomId = thread?.roomId;
    const roomMuted = mutedRoomIds.has(roomId);
    const toggleRoomMute = () => useMessengerStore.getState().toggleRoomMute(roomId, sessionIdentity);
    const notificationActionDisabled = returningToList || openingThread;

    return (
        <div ref={screenRef} className={layout.className}>
            {closeAction({ toggleRow: layout.showList && !searchBackAvailable, showNotification: !isWide || !showThread })}
            {layout.showList && (
                searchBackAvailable ? searchPanel(openingThread || returningToList, layout.showListNavigation && navigation)
                    : <ConversationListPanel headingLevel={headingLevel} access={access}
                    onOpenAi={id => screenMotion.navigate('forward', () => {
                        if (routeSelection) navigate('/messages', { replace: true });
                        setAiThread({ id, identity: sessionIdentity, revision: access.sessionRevision });
                    })}
                    onCancelReplyChoice={choosingReply ? () => setReplyChoice(null) : undefined}
                    inert={openingThread || returningToList}
                    lists={lists} showHidden={showHidden} filter={filter} onFilterChange={setConversationFilter}
                    onToggleHidden={() => setShowHidden(value => !value)}
                    onFindStore={findStore}
                    canAdminSupport={canAdminSupport} canOwnStores={canOwnStores} canFilterStoreReplies={canFilterStoreReplies}
                    notificationToggle={isWide && <ChatNotificationControl iconOnly scope="전체 채팅 알림"
                        state={notifications.state} onEnable={notifications.enable} onDisable={notifications.disable}
                        disabled={notificationActionDisabled} />}
                    rowProps={{ showThread, selection, onChoose: choose, onVisibilityChange: changeRowVisibility, onLeave: leaveRow }}
                    notificationVisible={notificationVisible}
                    notificationEntry={<CollapsibleContent id={notificationEntryId} open={notificationVisible}
                        aria-hidden={!notificationVisible || undefined} retainHeight animateOnMount={false}>
                        <ConversationRowActions key={sessionIdentity} title="RESERVE 알림" hidden={notificationHidden}
                            onVisibilityChange={changeNotificationVisibility}>
                            <ReservationNotificationEntry buttonRef={notificationEntryRef}
                                selected={showingNotifications} onSelect={openReservationNotifications} pollUnread={false} />
                        </ConversationRowActions>
                    </CollapsibleContent>}
                    navigation={layout.showListNavigation && navigation} />
            )}

            {showThread && !loading && !loadError && thread && canAdminSupport && !focusedMessageId
                && replyChoice?.identity === sessionIdentity && replyChoice.key === threadKey &&
                <AssistantRoomReply key={sendScope} identity={sessionIdentity} threadKey={threadKey}
                    kind={selection.kind} title={title} thread={thread} messages={messages} load={load}
                    send={sendAttachments} onClose={() => setReplyChoice(null)} reload={reload} />}
            {showingNotifications && <ReservationNotificationThread
                onBack={showConversationList} onAnimationEnd={handleThreadAnimationEnd}
                returningToList={returningToList}
                onOpenReservation={surface === 'panel' ? useMessengerStore.getState().closePanel : undefined} />}
            {showThread && (
                <ThreadPanel
                    onAnimationEnd={handleThreadAnimationEnd}
                    onBack={showConversationList}
                    backLabel={searchBackAvailable ? '검색 결과로 돌아가기' : undefined}
                    searchContext={focusedMessageId ? { onLatest: leaveMessageContext } : null}
                    returningToList={returningToList}
                    avatarProps={{ selection, thread: headingThread, selectedRow: headingRow }}
                    title={title}
                    titlePath={selection.kind === 'direct' ? authorPath(headingThread?.counterpartPublicProfileId)
                        : thread?.viewerRole === 'MEMBER' ? storeDetailPath({ publicId: thread.storePublicId })
                        : authorPath(thread?.counterpartPublicProfileId) || (thread?.viewerRole === 'OWNER'
                            && Number.isSafeInteger(thread.roomId) && thread.roomId > 0 ? `/profile/chat/${thread.roomId}` : null)}
                    onFollowTitle={onFollowTitle}
                    threadKind={threadKind}
                    notificationToggle={isWide && <ChatNotificationControl iconOnly scope="이 대화 알림"
                        state={{ status: roomMuted ? 'off' : 'enabled', enabled: !roomMuted }} onEnable={toggleRoomMute} onDisable={toggleRoomMute}
                        disabled={notificationActionDisabled || loading || !Number.isSafeInteger(roomId) || roomId <= 0} />}
                    moderationProps={{
                        thread,
                        onChanged: handleModerationChanged,
                        onHidden: handleVisibilityChanged,
                        onClear: row => removeHistory(row, false),
                        clearDisabled: !hasClearableHistory,
                        onLeave: leaveRow,
                        hidden: showHidden && Boolean(selectedRow?.roomId),
                        pending: selection.kind !== 'admin' && (loading || !thread),
                        disabled: returningToList || loading || sending,
                    }}
                    threadBodyRef={threadBodyRef}
                    retentionNoticeVisible={retentionNoticeVisible}
                    isSupport={selection.kind === 'support'}
                    bodyProps={{
                        loading,
                        loadError,
                        openError: storeOpenFailure?.scope === sendScope ? storeOpenFailure : null,
                        onReload: reload,
                        emptyText,
                        intro: {
                            show: showIntro,
                            store: showStoreIntro,
                            userName: user?.name,
                            title,
                            supportName: supportIdentity.name,
                            content: intro,
                            onAsk: chooseIntroQuestion,
                            disabled: sending,
                            draftKey: selectionKey,
                        },
                        messageProps: {
                            messages,
                            thread,
                            selection,
                            searchMessageId: focusedMessageId,
                            history: currentHistory,
                            onLoadOlder: loadOlderMessages,
                            onRetracted: updateMessage,
                            onReply: replyEnabled && !sending ? beginReply : undefined,
                        },
                    }}
                    composerAreaProps={{
                        closed: Boolean(focusedMessageId) || !loading && !loadError && thread?.canSend === false,
                        disabledMessage: focusedMessageId ? '최신 대화로 이동하면 답장할 수 있어요.' : disabledMessageOf(thread?.sendDisabledReason),
                        replyDraftTarget,
                        messageReply: replyId == null ? null : { target: selectedReply },
                        onCancelReply: () => { setReplyId(null); replyInput.current?.focus({ preventScroll: true }); },
                        draftKey: selectionKey,
                        sending,
                        onDraftChange: changeDraft,
                        composerProps: {
                            onSend: handleSend,
                            inputRef: replyInput,
                            files: imageDraft.files,
                            onStageFiles: imageDraft.choose,
                            onRemoveFile: imageDraft.remove,
                            onMovePhoto: imageDraft.movePhoto,
                            allowDocuments: imageDraft.documentsEnabled,
                            attachmentError: imageDraft.selectionError,
                            draftScope: imageDraft.scopeKey,
                            imageEnabled: selection.kind !== 'direct' && imageDraft.enabled,
                            imageLoading: imageDraft.loading,
                            imageError: selection.kind !== 'direct' && !loadError && !loading ? imageDraft.error : null,
                            imageRetrying: imageDraft.refetching,
                            onImageRetry: imageDraft.refetch,
                            disabled: loading || loadError,
                            onCancel: cancelSend,
                        },
                    }}
                />
            )}
            {layout.showPlaceholder && <ThreadPlaceholder />}
            {layout.showBottomNavigation && navigation}
        </div>
    );
};

MessengerContentBody.propTypes = {
    surface: PropTypes.oneOf(['page', 'panel']),
    initialStoreId: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
    initialSelection: PropTypes.shape({ kind: PropTypes.oneOf(['store', 'owner', 'support', 'direct']).isRequired, storeId: PropTypes.number, roomId: PropTypes.number }),
    coverImageSrc: PropTypes.string,
    onClose: PropTypes.func,
    onFollowTitle: PropTypes.func,
};

/** 고객지원 표시 이름·사진(관리자 › 채팅 관리 설정)을 메신저 전체(헤더·목록·홈·답변 말풍선)에 한 번만 내려준다. */
export default function MessengerContent(props) {
    const { intro: supportIntro } = useChatIntro('support');
    const supportIdentity = useMemo(() => ({
        name: supportIntro.displayName || SUPPORT_LABEL,
        avatarUrl: supportIntro.avatarUrl || null,
    }), [supportIntro.displayName, supportIntro.avatarUrl]);
    return (
        <SupportIdentityContext.Provider value={supportIdentity}>
            <MessengerContentBody {...props} />
        </SupportIdentityContext.Provider>
    );
}
MessengerContent.propTypes = MessengerContentBody.propTypes;
