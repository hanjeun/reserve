import { lazy, Suspense, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import PropTypes from 'prop-types';
import { Link, useLocation } from 'react-router-dom';
import { Dropdown } from 'antd';
import { QueryClientContext } from '@tanstack/react-query';
import { useStore } from 'zustand';
import useMessengerStore from '../../store/useMessengerStore';
import useAuthStore from '../../store/useAuthStore';
import { getLocalAiConversation } from '../../store/localAiConversation';
import { currentAiStorePublicId, storeDetailPath } from '../../utils/storePublicAddress';
import { benefitPath, publicPath } from '../../utils/publicAddress';
import { readAiReservationReply } from '../../utils/aiBookingDraft';
import useMessage from '../../hooks/useMessage';
import useDropdownFocus from '../../hooks/useDropdownFocus';
import { conversationConfirmation } from './conversationConfirmation';
import useTheme from '../../hooks/useTheme';
import { useChatBackground, useChatFlag, useChatFont } from '../../hooks/useChatPreferences';
import { replyMode } from './aiReplyOptions';
import { refreshLocalAiCredits } from './localAiStatusQuery';
import { ArrowLeftOutlined, DeleteOutlined, LogoutOutlined, MoreOutlined, SparkleOutlined } from '../common/icons';
import AnimatedContent from '../common/AnimatedContent';
import Bone from '../common/Bone';
import Button from '../common/Button';
import FilterMenu from '../common/FilterMenu';
import IdentityBadges from '../common/IdentityBadges';
import LoadingStatus from '../common/LoadingStatus';
import AssistantReservationSkeleton from './AssistantReservationSkeleton';
import Tooltip from '../common/Tooltip';
import AssistantWelcome from './AssistantWelcome';
import AiHelpSources from './AiHelpSources';
import AssistantReservationResults from './AssistantReservationResults';
import AssistantPreferenceControls from './AssistantPreferenceControls';
import ChatComposer from './ChatComposer';
import MessengerAvatar from './MessengerAvatar';

const MAX_LENGTH = 500;
const SPARKLE_ASSEMBLY_MS = 380;
const ThinkingOrb = lazy(() => import('thinking-orbs')
    .then(module => ({ default: module.ThinkingOrb }))
    .catch(() => ({ default: StillSparkleDots })));
const AssistantReservationConversation = lazy(() => import('./AssistantReservationDialog'));
const AssistantBookingConfirmation = lazy(() => import('./AssistantBookingConfirmation'));
const AssistantTask = lazy(() => import('./AssistantTask'));
const WatchStatus = lazy(() => import('./AssistantWatch').then(module => ({ default: module.WatchStatus })));
const stillMedia = () => window.matchMedia?.('(prefers-reduced-motion: reduce), (forced-colors: active)');
const prefersStill = () => stillMedia()?.matches ?? true;
function subscribeStillMedia(onChange) {
    const media = stillMedia();
    media?.addEventListener('change', onChange);
    return () => media?.removeEventListener('change', onChange);
}
const TOOL_STATUS = {
    search_stores: '가게를 찾고 있어요',
    search_available_stores: '예약 가능한 가게를 찾고 있어요',
    search_public_posts: '공개 게시물을 찾고 있어요',
    get_store_details: '가게 정보를 확인하고 있어요',
    get_store_availability: '예약 가능한 시간을 확인하고 있어요',
    list_my_reservations: '내 최근 예약을 확인하고 있어요',
    list_my_waiting: '내 웨이팅 순서를 확인하고 있어요',
    list_my_favorite_stores: '내 관심 가게를 확인하고 있어요',
    search_help: '도움말을 찾고 있어요',
    read_device_settings: '이 기기의 설정을 확인하고 있어요',
    prepare_preference_change: '바꿀 설정을 확인하고 있어요',
    get_my_unread: '안 읽은 메시지 수를 확인하고 있어요',
    choose_reply_conversation: '답장할 대화를 선택할 수 있게 준비하고 있어요',
};
// 도구 실행 전에는 질문의 주제만 안내하고, 실제 조회 여부는 서버가 보낸 단계로 표시해요.
const WAIT_TOPICS = [
    [/답장|답변초안/, ['답장 요청을 살펴보고 있어요', '대화 선택을 준비하고 있어요']],
    [/안읽|읽지않|메시지|메세지|대화방/, ['어떤 대화를 찾으시는지 살펴보고 있어요', '메시지 요청을 정리하고 있어요']],
    [/설정|말풍선|다크모드|라이트모드|글래스|계절효과/, ['어떤 설정인지 살펴보고 있어요', '설정 요청을 정리하고 있어요']],
    [/취소|환불|위약금/, ['취소와 환불에 관한 질문을 읽고 있어요', '확인할 조건을 정리하고 있어요']],
    [/웨이팅|대기|앞에몇팀/, ['대기 관련 질문을 살펴보고 있어요', '궁금하신 순서와 조건을 정리하고 있어요']],
    [/내예약|예약내역|예약목록/, ['내 예약에 관한 질문을 읽고 있어요', '확인할 예약 정보를 정리하고 있어요']],
    [/예약|빈자리|몇시|시간대|[0-9]명/, ['원하시는 예약 조건을 살펴보고 있어요', '날짜와 시간 조건을 정리하고 있어요']],
    [/찜|즐겨찾기|관심가게/, ['찜한 가게에 관한 질문을 읽고 있어요', '관심 가게 요청을 정리하고 있어요']],
    [/혜택|쿠폰|할인|피드|게시물|소식/, ['어떤 소식을 찾으시는지 살펴보고 있어요', '요청하신 내용을 정리하고 있어요']],
    [/방법|어떻게|이용안내|사용법/, ['궁금하신 이용 방법을 살펴보고 있어요', '안내할 순서를 정리하고 있어요']],
    [/가게|맛집|식당|카페|공방|근처|추천/, ['어떤 가게를 찾으시는지 살펴보고 있어요', '가게를 고를 조건을 정리하고 있어요']],
];
const DEFAULT_WAIT = ['질문을 확인하고 있어요', '질문의 요점을 정리하고 있어요', '어떻게 설명할지 생각하고 있어요'];
function waitingCopy(question) {
    const text = question.replace(/\s+/g, '');
    return WAIT_TOPICS.find(([pattern]) => pattern.test(text))?.[1] ?? DEFAULT_WAIT;
}
const WAIT_MESSAGE_MS = 3200;

function availabilityLabel(availability) {
    if (availability.dayBooking) return '날짜 단위로 예약할 수 있어요.';
    const times = availability.times ?? [];
    const total = availability.totalTimes > times.length ? ` (전체 ${availability.totalTimes}개)` : '';
    return times.length ? `예약 가능 · ${times.join(' · ')}${total}` : '';
}

function StoreResults({ stores, onNavigate }) {
    return stores.map(store => {
        const path = storeDetailPath(store);
        if (!path) return null;
        return <Link key={store.publicId} to={path} className="reserve-messenger-row reserve-messenger-ai-result" onClick={event => onNavigate(event, store)}>
            <MessengerAvatar variant="store" imageSrc={store.mainImageUrl} />
            <span className="reserve-messenger-row-copy">
                <span className="reserve-messenger-row-line"><strong className="reserve-messenger-badged-title">
                    <span className="reserve-messenger-title-text">{store.name}</span><IdentityBadges verifiedStore={store.verifiedBusiness === true} />
                </strong>
                </span>
                <span className="reserve-messenger-row-subtitle">{store.address}</span>
                {store.availability?.available && <span className="reserve-messenger-ai-times">{availabilityLabel(store.availability)}</span>}
                {stores.length > 1 && store.availability?.notice && <span className="reserve-messenger-ai-times">{store.availability.notice}</span>}
            </span>
        </Link>;
    });
}

StoreResults.propTypes = {
    stores: PropTypes.array.isRequired, onNavigate: PropTypes.func.isRequired,
};

function PostResults({ posts, onNavigate }) {
    return posts.map(post => {
        const path = post.type === 'BENEFIT' ? benefitPath(post.publicId)
            : post.type === 'FEED' ? publicPath('/feed/posts/', post.publicId) : null;
        if (!path) return null;
        return <Link key={path} to={path} className="reserve-messenger-row reserve-messenger-ai-result reserve-messenger-ai-post" onClick={onNavigate}>
            <span className="reserve-messenger-row-copy">
                <strong>{post.title}</strong>
                {post.description && <span className="reserve-messenger-row-subtitle">{post.description}</span>}
            </span>
        </Link>;
    });
}
PostResults.propTypes = { posts: PropTypes.array.isRequired, onNavigate: PropTypes.func.isRequired };

function AiHistorySkeleton() {
    return <LoadingStatus aria-label="AI 대화 불러오는 중" aria-busy="true">
        <div className="reserve-messenger-ai-history-skeleton" aria-hidden="true">
            <Bone width="46%" height={40} borderRadius={14} pageLoading={false} />
            <div className="reserve-messenger-ai-history-reply">
                <Bone width={18} height={18} borderRadius="50%" pageLoading={false} />
                <div>
                    <Bone width="84%" pageLoading={false} />
                    <Bone width="58%" pageLoading={false} />
                </div>
            </div>
        </div>
    </LoadingStatus>;
}

// 점이 모이는 위치는 SparkleGlyph의 24px 경로와 맞춘다.
const sparkleQuarter = [[0, -7.5], [.44, -6.04], [1.02, -4.74], [1.73, -3.59], [2.59, -2.59], [3.59, -1.73], [4.74, -1.02], [6.04, -.44]];
const sparklePoints = sparkleQuarter.flatMap(([x, y]) => [[10 + x, 12 + y], [10 - y, 12 + x], [10 - x, 12 - y], [10 + y, 12 - x]]);
sparklePoints.push([19.5, 2.5], [19.5, 3.75], [19.5, 5], [19.5, 6.25], [19.5, 7.5], [17, 5], [18.25, 5], [20.75, 5], [22, 5], [19.5, 18.5]);
const sparkleParticles = sparklePoints.map(([x, y], index) => ({
    x, y, direction: index * 2.4, reach: 1.65 + index % 4 * .45,
}));
function sparkleFrame(size, time, progress = 0) {
    const scale = size / 24;
    const spread = (1 - progress) ** 2;
    const dots = sparkleParticles.map(({ x, y, direction, reach }) => {
        const angle = direction + time;
        const distance = reach * (.84 + .16 * Math.sin(time - direction)) * spread;
        return { x: (x + Math.cos(angle) * distance) * scale, y: (y + Math.sin(angle) * distance) * scale,
            z: 0, r: .76 * scale, white: .06, a: .85 * (1 - progress ** 3) };
    });
    return { dots, lines: [] };
}

function StillSparkle() {
    return <SparkleOutlined className="reserve-messenger-ai-sparkle" aria-hidden="true" />;
}

function StillSparkleDots() {
    return <svg viewBox="0 0 20 20" width="20" height="20" fill="currentColor" aria-hidden="true">
        {sparkleFrame(20, 0).dots.map(({ x, y, r }, index) => <circle key={index} cx={x} cy={y} r={r} />)}
    </svg>;
}

function AiReplyMark({ pending, assembling, animated, interrupted }) {
    const { accentColors } = useTheme();
    const motion = useRef({ time: 0, startedAt: null });
    const frame = useCallback((size, time) => {
        const { startedAt, time: lastTime } = motion.current;
        if (startedAt === null) {
            motion.current.time = time;
            return sparkleFrame(size, time);
        }
        return sparkleFrame(size, lastTime, Math.min(1, (performance.now() - startedAt) / SPARKLE_ASSEMBLY_MS));
    }, []);
    useLayoutEffect(() => {
        if (!assembling) return undefined;
        const animation = motion.current;
        animation.startedAt = performance.now();
        return () => { animation.startedAt = null; };
    }, [assembling]);

    return <span className="reserve-messenger-ai-orb" aria-hidden="true" data-assembling={assembling || undefined}
        style={assembling ? { '--reserve-ai-sparkle-assembly-time': `${SPARKLE_ASSEMBLY_MS}ms` } : undefined}>
        {animated && (pending || assembling) && <Suspense fallback={<StillSparkleDots />}>
            <ThinkingOrb frame={frame} size={20} speed={0.54} color={accentColors.main} />
        </Suspense>}
        {animated && !pending && interrupted && <StillSparkleDots />}
        {(!animated || !pending && !interrupted) && <StillSparkle />}
    </span>;
}
AiReplyMark.propTypes = { pending: PropTypes.bool, assembling: PropTypes.bool, animated: PropTypes.bool, interrupted: PropTypes.bool };

function AiPendingStatus({ toolMessage, messages, still }) {
    const [index, setIndex] = useState(0);
    useEffect(() => {
        if (toolMessage || still) return undefined;
        const timer = window.setInterval(() => setIndex(current => (current + 1) % messages.length), WAIT_MESSAGE_MS);
        return () => window.clearInterval(timer);
    }, [toolMessage, still, messages]);
    const message = toolMessage ?? messages[still ? 0 : index % messages.length];
    return <>
        <span className="reserve-messenger-sr-only">{toolMessage ?? messages[0]}</span>
        <AnimatedContent as="span" className="reserve-messenger-ai-progress" aria-hidden="true" ready={!still} data-still={still || undefined}
            direction="up" duration={160}
            motionKey={message} style={{ '--reserve-ai-shimmer-spread': `${message.length * 2}px` }}>
            {message}
        </AnimatedContent>
    </>;
}

AiPendingStatus.propTypes = { toolMessage: PropTypes.string, messages: PropTypes.arrayOf(PropTypes.string).isRequired, still: PropTypes.bool.isRequired };

function AiReply({ turn, pending, phase, arrived, still, fast, onNavigate, onReveal, actionRef, onCompleteReservation, onReservationBusy,
    onResolveControls, onOpenUnread, onPrepareReply, allowNext, preapproved }) {
    const { answer, partialText } = turn;
    const [assembled, setAssembled] = useState(false);
    const animated = !still && typeof window.CanvasRenderingContext2D === 'function';
    const assembling = animated && !fast && arrived && Boolean(answer) && !assembled;
    useEffect(() => {
        if (!assembling) return undefined;
        const timer = window.setTimeout(() => setAssembled(true), SPARKLE_ASSEMBLY_MS);
        return () => window.clearTimeout(timer);
    }, [assembling]);
    useLayoutEffect(() => {
        if (assembled && arrived) onReveal();
    }, [assembled, arrived, onReveal]);
    if (pending || assembling) {
        const toolMessage = Object.hasOwn(TOOL_STATUS, phase) ? TOOL_STATUS[phase] : null;
        const status = assembling ? '답변을 정리하고 있어요' : toolMessage ?? (partialText ? '답변을 작성하고 있어요' : null);
        const messages = waitingCopy(turn.question);
        return <div className="reserve-messenger-ai-pending" role="status" aria-label={status ?? messages[0]}>
            <AiReplyMark pending={pending} assembling={assembling} animated={animated} />
            <AiPendingStatus toolMessage={status} messages={messages} still={still} />
        </div>;
    }
    if (turn.stopped && !partialText) return <p className="reserve-messenger-ai-stopped"
        role={turn.error ? 'alert' : undefined}>{turn.error || '답변을 중지했어요.'}</p>;
    if (!answer && !partialText) return <div className="reserve-messenger-ai-answer">
        <p className="reserve-chat-message-bubble reserve-chat-text-bubble">{turn.error || '아직 받은 답변이 없어요.'}</p>
    </div>;

    const { stores, posts, reservations, sources, bookingDraft, reservationAction, reservationOutcome, reservationReplies, searchContext } = answer ?? {};
    const onlyStore = stores?.length === 1 ? stores[0] : null;
    const timesInMessage = answer?.inlineAvailability || onlyStore?.availability && searchContext?.storePublicId === onlyStore.publicId;
    const showBooking = actionRef && bookingDraft;
    const controls = answer?.privateData ? answer.controls : null;
    const inactive = controls?.kind === 'change' && !onResolveControls;
    const message = inactive ? '이 설정 변경 요청은 끝났어요.'
        : !showBooking && controls?.kind !== 'change' && (answer?.message || partialText);
    return <div className="reserve-messenger-ai-answer" role="group" aria-label="AI 도우미 답변"
        data-arrived={(!still && arrived) || undefined}>
        <AiReplyMark animated={animated} interrupted={turn.stopped || Boolean(turn.error)} />
        {message && <p className="reserve-chat-message-bubble reserve-chat-text-bubble">{message}</p>}
        {controls?.kind === 'unread' && onOpenUnread && <Button variant="ghost-sm-primary" size="sm"
            onClick={onOpenUnread}>안 읽은 대화 보기</Button>}
        {controls?.kind === 'reply' && onPrepareReply && <Button variant="ghost-sm-primary" size="sm"
            onClick={onPrepareReply}>답장할 대화 선택</Button>}
        {(controls?.kind === 'read' || controls?.kind === 'change') && !inactive &&
            <AssistantPreferenceControls controls={controls} prompt={answer.message} resolve={onResolveControls}
                allowNext={allowNext} preapproved={preapproved} />}
        {!showBooking && !message && !controls && !reservationOutcome && !stores?.length && !posts?.length && !reservations?.length && !sources?.length && <small>저장된 답변 내용이 없어요.</small>}
        {!timesInMessage && !bookingDraft && <StoreResults stores={stores ?? []} onNavigate={onNavigate} />}
        {reservationReplies?.length > 0 && <div>
            {reservationReplies.map((reply, index) => <p key={index}
                className="reserve-chat-message-bubble reserve-chat-text-bubble reserve-messenger-ai-question">{reply}</p>)}
        </div>}
        {showBooking && <Suspense fallback={<AssistantReservationSkeleton label="예약 조건을 불러오는 중" />}>
            <AssistantBookingConfirmation ref={actionRef} draft={bookingDraft} onBusy={onReservationBusy}
                completed={text => onCompleteReservation(turn.id, text)} />
        </Suspense>}
        {actionRef && reservationAction && <Suspense fallback={<AssistantReservationSkeleton label="예약 정보를 불러오는 중" />}>
            <AssistantReservationConversation ref={actionRef} proposal={reservationAction} onBusy={onReservationBusy}
                completed={text => onCompleteReservation(turn.id, text)} />
        </Suspense>}
        {reservationOutcome && <p className="reserve-chat-message-bubble reserve-chat-text-bubble" role="status">{reservationOutcome}</p>}
        {reservationOutcome && <Link to="/my-reservations" className="reserve-text-link" onClick={onNavigate}>내 예약에서 보기</Link>}
        <PostResults posts={posts ?? []} onNavigate={onNavigate} />
        <AssistantReservationResults reservations={reservations} onNavigate={onNavigate} />
        {sources?.length > 0 && <AiHelpSources sources={sources} />}
        {turn.stopped && !pending && !turn.error && <div className="reserve-messenger-ai-stopped">답변을 중지했어요.</div>}
        {turn.error && <div role="alert">{turn.error}</div>}
    </div>;
}

AiReply.propTypes = {
    fast: PropTypes.bool,
    still: PropTypes.bool.isRequired,
    onResolveControls: PropTypes.func, onOpenUnread: PropTypes.func, onPrepareReply: PropTypes.func,
    allowNext: PropTypes.bool, preapproved: PropTypes.bool,
    turn: PropTypes.object.isRequired, pending: PropTypes.bool.isRequired, phase: PropTypes.string, arrived: PropTypes.bool.isRequired,
    onNavigate: PropTypes.func.isRequired, onReveal: PropTypes.func.isRequired, actionRef: PropTypes.object,
    onCompleteReservation: PropTypes.func.isRequired, onReservationBusy: PropTypes.func.isRequired,
};

export default function LocalAiAssistant({ headingLevel, memberId, threadId, canSend, onBack, backLabel = '메시지 홈으로 돌아가기', onOpenUnread, onPrepareReply, localAutomation = false, localModel }) {
    const titleId = useId();
    const { backgroundStyle } = useChatBackground();
    const { size } = useChatFont();
    const [progress] = useChatFlag('progress');
    const still = useSyncExternalStore(subscribeStillMedia, prefersStill, () => true) || !progress;
    const backButton = useRef(null);
    const inputRef = useRef(null);
    const feedRef = useRef(null);
    const followLatest = useRef(true);
    const lastScrollTop = useRef(0);
    const olderAnchor = useRef(null);
    const confirmation = useRef(null);
    const menuButton = useRef(null);
    const [menuOpen, setMenuOpen] = useState(false);
    const menuFocus = useDropdownFocus();
    const actionRef = useRef(null);
    const [busyRevision, setBusyRevision] = useState(null);
    const sessionRevision = useAuthStore(state => state.sessionRevision);
    const queryClient = useContext(QueryClientContext);
    const reservationBusy = busyRevision === sessionRevision;
    const setReservationBusy = useCallback(busy => setBusyRevision(current =>
        busy ? sessionRevision : current === sessionRevision ? null : current), [sessionRevision]);
    const closePanel = useMessengerStore(state => state.closePanel);
    const [conversation] = useState(() => getLocalAiConversation(memberId, threadId));
    const { turns, draft, effort, localOnly, speed, pendingId, phase, sentId, arrivedId, error, storageWarning, clearing,
        historyLoading, hasOlder, loadingOlder, contextEnabled, appearanceGrant } = useStore(conversation.state);
    useEffect(() => {
        if (!appearanceGrant) return undefined;
        const timer = window.setTimeout(conversation.revokeAppearanceGrant, Math.max(0, appearanceGrant.expiresAt - Date.now()));
        return () => window.clearTimeout(timer);
    }, [appearanceGrant, conversation]);
    const { ready, mode, modes, label: modeLabel } = replyMode(effort, localOnly, localModel);
    const localUnavailable = localOnly && !ready;
    const { pathname } = useLocation();
    const { confirm, message } = useMessage();
    const lastTurn = turns.at(-1);
    const actionKind = lastTurn?.answer?.bookingDraft ? 'CREATE' : lastTurn?.answer?.reservationAction?.kind;
    const activeAction = canSend && !clearing && !pendingId && actionKind ? lastTurn.id : null;
    const Heading = headingLevel === 1 ? 'h1' : 'h2';
    const scrollToLatest = useCallback(() => {
        const feed = feedRef.current;
        if (feed && !olderAnchor.current && followLatest.current) {
            feed.scrollTop = feed.scrollHeight;
            lastScrollTop.current = feed.scrollTop;
        }
    }, []);

    useLayoutEffect(() => {
        conversation.open();
        backButton.current?.focus({ preventScroll: true });
        return () => confirmation.current?.destroy();
    }, [conversation]);
    useLayoutEffect(() => {
        const feed = feedRef.current;
        if (!feed) return;
        const anchor = olderAnchor.current;
        if (anchor && !loadingOlder) {
            if (anchor.node.isConnected) {
                // 조회 도중 사용자가 더 움직인 거리까지 살려 기존 첫 질문의 위치 차이만 보정해요.
                const offset = anchor.node.getBoundingClientRect().top - feed.getBoundingClientRect().top + feed.scrollTop;
                feed.scrollTop += offset - anchor.offset;
                lastScrollTop.current = feed.scrollTop;
                if (anchor.restoreFocus && document.activeElement === document.body) {
                    anchor.node.focus({ preventScroll: true });
                }
            }
            olderAnchor.current = null;
        } else scrollToLatest();
    }, [turns, pendingId, error, hasOlder, loadingOlder, scrollToLatest]);

    const loadOlder = () => {
        const feed = feedRef.current;
        const first = feed?.querySelector('.reserve-messenger-ai-turn');
        if (!hasOlder || loadingOlder || clearing || olderAnchor.current || !first) return;
        followLatest.current = false;
        olderAnchor.current = {
            node: first, offset: first.getBoundingClientRect().top - feed.getBoundingClientRect().top + feed.scrollTop,
            restoreFocus: feed.querySelector('.reserve-messenger-history-action button') === document.activeElement,
        };
        void conversation.loadOlder();
    };
    const submit = method => {
        olderAnchor.current = null;
        followLatest.current = true;
        const request = method(currentAiStorePublicId(pathname));
        if (queryClient) void request.finally(() => refreshLocalAiCredits(queryClient, memberId, sessionRevision));
    };
    const send = () => {
        const question = draft.trim();
        if (reservationBusy || localUnavailable || !question) return;
        if (activeAction) {
            if (actionRef.current?.reply(question)) {
                olderAnchor.current = null;
                followLatest.current = true;
                conversation.recordReservationReply(activeAction, question);
                return;
            }
            if (!actionRef.current && readAiReservationReply(question, actionKind)) {
                message.info('예약 정보를 불러오는 중이에요.');
                return;
            }
        }
        submit(conversation.ask);
    };
    const completeReservation = (turnId, text) => {
        setReservationBusy(false);
        conversation.completeReservationAction(turnId, text);
    };

    const manage = async ({ key }) => {
        setMenuOpen(false);
        if (key === 'revoke') { conversation.revokeAppearanceGrant(); return; }
        if (key === 'reply') { if (canSend && !pendingId && !clearing && !reservationBusy) onPrepareReply?.(); return; }
        const leave = key === 'leave';
        if ((!leave && key !== 'clear') || confirmation.current || clearing || reservationBusy) return;
        let left = false;
        confirmation.current = confirm({
            ...conversationConfirmation(leave, true),
            onOk: async () => {
                if (useAuthStore.getState().sessionRevision !== sessionRevision) return;
                try {
                    if (!await conversation.clear({ leave })) return;
                    left = leave;
                    void queryClient?.invalidateQueries({ queryKey: ['local-ai-history-exists', memberId, sessionRevision] });
                    void queryClient?.invalidateQueries({ queryKey: ['local-ai-threads', memberId, sessionRevision] });
                }
                catch (failure) { message.error('대화를 지우지 못했어요. 다시 시도해주세요.'); throw failure; }
            },
            afterClose: () => {
                confirmation.current = null;
                if (!menuButton.current?.isConnected || useAuthStore.getState().sessionRevision !== sessionRevision) return;
                if (left) onBack();
                else menuButton.current.focus({ preventScroll: true });
            },
        });
        await confirmation.current;
    };

    const closeForLink = (event, store) => {
        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        if (store) conversation.selectStore(store);
        closePanel();
    };
    return <section className="reserve-messenger-ai sentry-block" aria-labelledby={titleId} style={backgroundStyle} data-chat-font={size}>
        <header className="reserve-messenger-thread-heading">
            <button ref={backButton} type="button" className="reserve-messenger-mobile-back" aria-label={backLabel} onClick={onBack}>
                <ArrowLeftOutlined aria-hidden="true" />
            </button>
            <Heading id={titleId} className="reserve-messenger-ai-heading"><SparkleOutlined className="reserve-messenger-ai-sparkle" aria-hidden="true" /> AI 도우미</Heading>
            <Dropdown trigger={['click']} open={menuOpen} onOpenChange={setMenuOpen} {...menuFocus} menu={{ onClick: manage, items: [
                ...(onPrepareReply && canSend ? [{ key: 'reply', label: '답장할 대화 선택', icon: <SparkleOutlined aria-hidden="true" />,
                    disabled: Boolean(pendingId) || clearing || reservationBusy }] : []),
                ...(appearanceGrant ? [{ key: 'revoke', label: '디자인 변경 허용 취소' }] : []),
                { key: 'clear', label: '대화 내용 삭제', icon: <DeleteOutlined aria-hidden="true" />, disabled: !turns.length || clearing || reservationBusy, danger: true },
                { key: 'leave', label: '채팅방 나가기', icon: <LogoutOutlined aria-hidden="true" />, disabled: clearing || reservationBusy },
            ] }}>
                <Tooltip title="대화 관리" disabled={menuOpen}><button ref={menuButton} type="button" className="reserve-chat-icon-button"
                    aria-label="AI 대화 관리" aria-haspopup="menu" aria-expanded={menuOpen}
                    onKeyDown={event => {
                        if (!menuOpen && ['ArrowDown', 'ArrowUp'].includes(event.key)) { event.preventDefault(); setMenuOpen(true); }
                        if (menuOpen && event.key === 'Escape') { event.stopPropagation(); setMenuOpen(false); }
                    }}>
                    <MoreOutlined aria-hidden="true" />
                </button></Tooltip>
            </Dropdown>
        </header>
        <div className="reserve-messenger-thread-body reserve-messenger-thread-body--support" ref={feedRef}
            onScroll={({ currentTarget }) => {
                const top = currentTarget.scrollTop;
                const movingUp = top < lastScrollTop.current;
                lastScrollTop.current = top;
                followLatest.current = currentTarget.scrollHeight - top - currentTarget.clientHeight < 48;
                if (movingUp && top <= 32) loadOlder();
            }}>
            {historyLoading && !turns.length && <AiHistorySkeleton />}
            {canSend && !historyLoading && !turns.length && !pendingId && !clearing && !error &&
                <AssistantWelcome local={localOnly && ready} disabled={Boolean(draft) || Boolean(localUnavailable)}
                    onChoose={question => {
                        conversation.setDraft(question);
                        inputRef.current?.focus({ preventScroll: true });
                    }} />}
            {hasOlder && <div className="reserve-messenger-history-action">
                <Button variant="ghost-sm" size="sm" loading={loadingOlder} disabled={clearing}
                    onClick={loadOlder}>이전 대화 더 보기</Button>
            </div>}
            <div role="log" aria-label="AI 도우미 대화" aria-live={sentId || pendingId || arrivedId || activeAction ? 'polite' : 'off'}>
                {turns.map(turn => <div key={turn.id} className="reserve-messenger-ai-turn" tabIndex={-1}>
                    <p className="reserve-chat-message-bubble reserve-chat-text-bubble reserve-messenger-ai-question"
                        data-sent={turn.id === sentId || undefined}>{turn.question}</p>
                    <AiReply key={sessionRevision} turn={turn} still={still} fast={speed === 'fast'} pending={turn.id === pendingId} phase={turn.id === pendingId ? phase : null}
                        arrived={turn.id === arrivedId} onNavigate={closeForLink} onReveal={scrollToLatest}
                        onOpenUnread={canSend && !pendingId && !clearing && turn === lastTurn ? onOpenUnread : undefined}
                        onPrepareReply={canSend && !pendingId && !clearing && turn === lastTurn ? onPrepareReply : undefined}
                        onResolveControls={canSend && !pendingId && !clearing && turn === lastTurn && turn.answer?.controls
                            ? (text, apply, option) => conversation.resolveControls(turn.id, turn.answer.controls, text, apply, option) : undefined}
                        allowNext={contextEnabled}
                        preapproved={Boolean(appearanceGrant && turn.id === arrivedId && appearanceGrant.setting === turn.answer?.controls?.setting)}
                        actionRef={turn.id === activeAction ? actionRef : undefined} onCompleteReservation={completeReservation}
                        onReservationBusy={setReservationBusy} />
                    {canSend && !pendingId && !clearing && turn === lastTurn && turn.answer?.privateData && turn.answer.task
                        && (contextEnabled || !turn.answer.task.storePublicId)
                        && <Suspense fallback={<AssistantReservationSkeleton label="작업 준비 중" compact />}>
                            <AssistantTask task={turn.answer.task} memberId={memberId} revision={sessionRevision}
                                localAutomation={localAutomation}
                                review={(task, time) => conversation.reviewWatchedSlot(turn.id, task, time)} onNavigate={closeForLink} />
                        </Suspense>}
                </div>)}
                {localAutomation && <Suspense fallback={null}>
                    <WatchStatus memberId={memberId} revision={sessionRevision} onNavigate={closeForLink} />
                </Suspense>}
                {error && <p role="alert">{error}</p>}
                {storageWarning && <p role="alert">브라우저 저장소를 사용할 수 없어 새로고침하면 일부 대화가 사라질 수 있어요.</p>}
            </div>
        </div>
        <div className="reserve-messenger-composer-wrap">
            <ChatComposer inputRef={inputRef} value={draft} onChange={conversation.setDraft} onSend={send}
                onRestart={turns.at(-1)?.stopped ? () => submit(conversation.restart) : undefined}
                onCancel={conversation.cancel} cancelText="답변 중지"
                sending={Boolean(pendingId)} disabled={!canSend || localUnavailable || clearing || reservationBusy} maxLength={MAX_LENGTH}
                inputLabel="AI 도우미에게 질문" placeholder={!canSend ? '지금은 이전 대화만 볼 수 있어요' : localUnavailable ? '로컬 모델에 연결할 수 없어요' : 'AI에 물어보기'} sendText="AI로 질문 보내기"
                modeControl={<FilterMenu value={mode} options={modes} onChange={conversation.setEffort}
                    placement="topRight" className="reserve-chat-effort" disabled={!canSend || clearing || Boolean(pendingId)}
                    aria-label={`답변 방식, ${modeLabel}`} />} />
        </div>
    </section>;
}

LocalAiAssistant.propTypes = {
    threadId: PropTypes.string,
    localAutomation: PropTypes.bool,
    localModel: PropTypes.string,
    onOpenUnread: PropTypes.func,
    onPrepareReply: PropTypes.func,
    headingLevel: PropTypes.oneOf([1, 2]).isRequired,
    memberId: PropTypes.oneOfType([PropTypes.number, PropTypes.string]).isRequired,
    canSend: PropTypes.bool.isRequired,
    onBack: PropTypes.func.isRequired,
    backLabel: PropTypes.string,
};
