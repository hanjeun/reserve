import { lazy, Suspense, useCallback, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import PropTypes from 'prop-types';
import { Link, useLocation } from 'react-router-dom';
import { Dropdown } from 'antd';
import { useStore } from 'zustand';
import useMessengerStore from '../../store/useMessengerStore';
import useAuthStore from '../../store/useAuthStore';
import { getLocalAiConversation } from '../../store/localAiConversation';
import { currentAiStorePublicId, storeDetailPath } from '../../utils/storePublicAddress';
import { benefitPath, publicPath } from '../../utils/publicAddress';
import { readAiReservationAction } from '../../utils/aiBookingDraft';
import { RESERVATION_STATUS_LABELS } from '../../constants/status';
import useMessage from '../../hooks/useMessage';
import useTheme from '../../hooks/useTheme';
import { ArrowLeftOutlined, DeleteOutlined, LogoutOutlined, MoreOutlined, SparkleOutlined } from '../common/icons';
import RollingFieldValue from '../common/RollingFieldValue';
import Bone from '../common/Bone';
import Button from '../common/Button';
import FilterMenu from '../common/FilterMenu';
import IdentityBadges from '../common/IdentityBadges';
import LoadingStatus from '../common/LoadingStatus';
import Tooltip from '../common/Tooltip';
import AiHelpSources from './AiHelpSources';
import ChatComposer from './ChatComposer';
import MessengerAvatar from './MessengerAvatar';

const MAX_LENGTH = 500;
const SPARKLE_ASSEMBLY_MS = 380;
const ThinkingOrb = lazy(() => import('thinking-orbs')
    .then(module => ({ default: module.ThinkingOrb }))
    .catch(() => ({ default: StillSparkleDots })));
const AssistantReservationDialog = lazy(() => import('./AssistantReservationDialog'));
const AssistantBookingConfirmation = lazy(() => import('./AssistantBookingConfirmation'));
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
};
const WAIT_MESSAGES = ['질문을 확인하고 있어요', '질문에 맞는 답을 준비하고 있어요', '답변을 기다리고 있어요'];
const WAIT_MESSAGE_MS = 3200;
const EFFORT_OPTIONS = [
    { value: 'low', label: '빠르게' },
    { value: 'medium', label: '기본' },
    { value: 'high', label: '깊게 생각하기', triggerLabel: '깊게' },
];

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

function ReservationProposal({ action, onOpen }) {
    const [expired, setExpired] = useState(() => action.expiresAt <= Date.now());
    useEffect(() => {
        const timer = window.setTimeout(() => setExpired(true), Math.max(0, action.expiresAt - Date.now()));
        return () => window.clearTimeout(timer);
    }, [action.expiresAt]);
    if (expired) return null;
    return <Button variant="outline" size="sm" className="reserve-messenger-ai-booking-action" onClick={() => {
        const current = readAiReservationAction(action);
        if (current) onOpen(current);
        else setExpired(true);
    }}>{action.kind === 'UPDATE' ? '변경할 예약 선택' : '취소할 예약 선택'}</Button>;
}

ReservationProposal.propTypes = { action: PropTypes.object.isRequired, onOpen: PropTypes.func.isRequired };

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

function AiPendingStatus({ toolMessage }) {
    const still = useSyncExternalStore(subscribeStillMedia, prefersStill, () => true);
    const [index, setIndex] = useState(0);
    useEffect(() => {
        if (toolMessage || still) return undefined;
        const timer = window.setInterval(() => setIndex(current => (current + 1) % WAIT_MESSAGES.length), WAIT_MESSAGE_MS);
        return () => window.clearInterval(timer);
    }, [toolMessage, still]);
    const message = toolMessage ?? WAIT_MESSAGES[still ? 0 : index];
    return <>
        <span className="reserve-messenger-sr-only">{toolMessage ?? WAIT_MESSAGES[0]}</span>
        <span aria-hidden="true" style={{ '--reserve-ai-shimmer-spread': `${message.length * 2}px` }}>
            {still ? message : <RollingFieldValue value={message} direction="up">{message}</RollingFieldValue>}
        </span>
    </>;
}

AiPendingStatus.propTypes = { toolMessage: PropTypes.string };

function AiReply({ turn, pending, phase, arrived, onNavigate, onReveal, onOpenReservation, onCompleteReservation, canOpenBooking, onConfirmSupport }) {
    const { answer, partialText } = turn;
    const still = useSyncExternalStore(subscribeStillMedia, prefersStill, () => true);
    const [assembled, setAssembled] = useState(false);
    const animated = !still && typeof window.CanvasRenderingContext2D === 'function';
    const assembling = animated && arrived && Boolean(answer) && !assembled;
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
        return <div className="reserve-messenger-ai-pending" role="status" aria-label={status ?? WAIT_MESSAGES[0]}>
            <AiReplyMark pending={pending} assembling={assembling} animated={animated} />
            <AiPendingStatus toolMessage={status} />
        </div>;
    }
    if (turn.stopped && !partialText) return <p className="reserve-messenger-ai-stopped"
        role={turn.error ? 'alert' : undefined}>{turn.error || '답변을 중지했어요.'}</p>;
    if (!answer && !partialText) return <div className="reserve-messenger-ai-answer">
        <p className="reserve-chat-message-bubble reserve-chat-text-bubble">{turn.error || '아직 받은 답변이 없어요.'}</p>
    </div>;

    const { stores, posts, reservations, sources, bookingDraft, reservationAction, reservationOutcome, searchContext } = answer ?? {};
    const onlyStore = stores?.length === 1 ? stores[0] : null;
    const timesInMessage = answer?.inlineAvailability || onlyStore?.availability && searchContext?.storePublicId === onlyStore.publicId;
    const showBooking = canOpenBooking && bookingDraft;
    const message = reservationOutcome || (!showBooking && (answer?.message || partialText));
    return <div className="reserve-messenger-ai-answer" role="group" aria-label="AI 도우미 답변"
        data-arrived={arrived || undefined}>
        <AiReplyMark animated={animated} interrupted={turn.stopped || Boolean(turn.error)} />
        {message && <p role={reservationOutcome ? 'status' : undefined} className="reserve-chat-message-bubble reserve-chat-text-bubble">{message}</p>}
        {!showBooking && !message && !stores?.length && !posts?.length && !reservations?.length && !sources?.length && <small>저장된 답변 내용이 없어요.</small>}
        {!timesInMessage && !bookingDraft && <StoreResults stores={stores ?? []} onNavigate={onNavigate} />}
        {showBooking && <Suspense fallback={<LoadingStatus aria-label="예약 조건을 불러오는 중" />}>
            <AssistantBookingConfirmation key={bookingDraft.expiresAt} draft={bookingDraft} completed={text => onCompleteReservation(turn.id, text)} />
        </Suspense>}
        {canOpenBooking && reservationAction && <ReservationProposal key={reservationAction.expiresAt}
            action={reservationAction} onOpen={proposal => onOpenReservation(turn.id, proposal)} />}
        {reservationOutcome && <Link to="/my-reservations" className="reserve-text-link" onClick={onNavigate}>내 예약에서 보기</Link>}
        <PostResults posts={posts ?? []} onNavigate={onNavigate} />
        {reservations?.length > 0 && <>
            <ul className="reserve-messenger-ai-reservations">
                {reservations.map((booking, index) => <li key={index}>
                    <strong>{booking.storeName}</strong>
                    <span>{booking.date} · {booking.time} · {RESERVATION_STATUS_LABELS[booking.status] ?? '상태 확인 필요'}</span>
                </li>)}
            </ul>
            <Link to="/my-reservations" className="reserve-text-link" onClick={onNavigate}>내 예약에서 보기</Link>
        </>}
        {sources?.length > 0 && <AiHelpSources sources={sources} />}
        {answer?.supportOffer && onConfirmSupport && <Button variant="outline" size="sm"
            className="reserve-messenger-ai-booking-action" onClick={onConfirmSupport}>문의 접수하기</Button>}
        {turn.stopped && !pending && !turn.error && <div className="reserve-messenger-ai-stopped">답변을 중지했어요.</div>}
        {turn.error && <div role="alert">{turn.error}</div>}
    </div>;
}

AiReply.propTypes = {
    onConfirmSupport: PropTypes.func,
    turn: PropTypes.object.isRequired, pending: PropTypes.bool.isRequired, phase: PropTypes.string, arrived: PropTypes.bool.isRequired,
    onNavigate: PropTypes.func.isRequired, onReveal: PropTypes.func.isRequired, onOpenReservation: PropTypes.func.isRequired,
    onCompleteReservation: PropTypes.func.isRequired, canOpenBooking: PropTypes.bool,
};

export default function LocalAiAssistant({ headingLevel, memberId, canSend, providerName, onBack }) {
    const titleId = useId();
    const backButton = useRef(null);
    const feedRef = useRef(null);
    const followLatest = useRef(true);
    const lastScrollTop = useRef(0);
    const olderAnchor = useRef(null);
    const confirmation = useRef(null);
    const menuButton = useRef(null);
    const [menuOpen, setMenuOpen] = useState(false);
    const [reservationDialog, setReservationDialog] = useState(null);
    const sessionRevision = useAuthStore(state => state.sessionRevision);
    const closePanel = useMessengerStore(state => state.closePanel);
    const [conversation] = useState(() => getLocalAiConversation(memberId));
    const { turns, draft, effort, pendingId, phase, sentId, arrivedId, error, storageWarning, clearing,
        historyLoading, hasOlder, loadingOlder } = useStore(conversation.state);
    const { pathname } = useLocation();
    const { confirm, message } = useMessage();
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
        void method(currentAiStorePublicId(pathname));
    };

    const manage = ({ key }) => {
        setMenuOpen(false);
        if (key === 'leave') { onBack(); return; }
        if (confirmation.current) return;
        confirmation.current = confirm({
            title: 'AI 대화 내용을 삭제할까요?',
            content: '이 브라우저에 저장된 내 AI 질문과 답변을 모두 지워요. 삭제한 대화는 복구할 수 없어요.',
            okText: '삭제', okButtonProps: { danger: true }, focusable: { autoFocusButton: 'cancel' },
            onOk: async () => {
                try { await conversation.clear(); }
                catch (failure) { message.error('대화를 지우지 못했어요. 다시 시도해주세요.'); throw failure; }
            },
            afterClose: () => { confirmation.current = null; menuButton.current?.focus({ preventScroll: true }); },
        });
    };

    const closeForLink = (event, store) => {
        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        if (store) conversation.selectStore(store);
        closePanel();
    };
    const closeReservation = () => setReservationDialog(current => current && { ...current, open: false });
    const openReservation = (turnId, proposal) => setReservationDialog(current => current
        ?? { turnId, proposal, open: true, sessionRevision });
    const currentDialog = reservationDialog?.sessionRevision === sessionRevision ? reservationDialog : null;
    return <section className="reserve-messenger-ai sentry-block" aria-labelledby={titleId}>
        {currentDialog && <Suspense fallback={null}>
            <AssistantReservationDialog proposal={currentDialog.proposal} open={currentDialog.open} onClose={closeReservation}
                afterClose={() => setReservationDialog(null)} completed={text => {
                    conversation.completeReservationAction(currentDialog.turnId, text);
                    closeReservation();
                }} />
        </Suspense>}
        <header className="reserve-messenger-thread-heading">
            <button ref={backButton} type="button" className="reserve-messenger-mobile-back" aria-label="메시지 홈으로 돌아가기" onClick={onBack}>
                <ArrowLeftOutlined aria-hidden="true" />
            </button>
            <Heading id={titleId} className="reserve-messenger-ai-heading"><SparkleOutlined className="reserve-messenger-ai-sparkle" aria-hidden="true" /> AI 도우미</Heading>
            <Dropdown trigger={['click']} open={menuOpen} onOpenChange={setMenuOpen} autoFocus menu={{ onClick: manage, items: [
                { key: 'clear', label: '대화 내용 삭제', icon: <DeleteOutlined aria-hidden="true" />, disabled: !turns.length || clearing, danger: true },
                { key: 'leave', label: '채팅방 나가기', icon: <LogoutOutlined aria-hidden="true" /> },
            ] }}>
                <Tooltip title="대화 관리" disabled={menuOpen}><button ref={menuButton} type="button" className="reserve-chat-icon-button"
                    aria-label="AI 대화 관리" aria-haspopup="menu" aria-expanded={menuOpen}
                    onKeyDown={event => {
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
            {hasOlder && <div className="reserve-messenger-history-action">
                <Button variant="ghost-sm" size="sm" loading={loadingOlder} disabled={clearing}
                    onClick={loadOlder}>이전 대화 더 보기</Button>
            </div>}
            <div role="log" aria-label="AI 도우미 대화" aria-live={sentId || pendingId || arrivedId ? 'polite' : 'off'}>
                {turns.map(turn => <div key={turn.id} className="reserve-messenger-ai-turn" tabIndex={-1}>
                    <p className="reserve-chat-message-bubble reserve-chat-text-bubble reserve-messenger-ai-question"
                        data-sent={turn.id === sentId || undefined}>{turn.question}</p>
                    <AiReply turn={turn} pending={turn.id === pendingId} phase={turn.id === pendingId ? phase : null}
                        arrived={turn.id === arrivedId} onNavigate={closeForLink} onReveal={scrollToLatest}
                        onConfirmSupport={canSend && !clearing && !pendingId && turn.id === turns.at(-1)?.id
                            ? () => submit(conversation.confirmSupport) : undefined}
                        onOpenReservation={openReservation} onCompleteReservation={conversation.completeReservationAction} canOpenBooking={canSend && !clearing} />
                </div>)}
                {error && <p role="alert">{error}</p>}
                {storageWarning && <p role="alert">브라우저 저장소를 사용할 수 없어 새로고침하면 일부 대화가 사라질 수 있어요.</p>}
            </div>
        </div>
        <div className="reserve-messenger-composer-wrap">
            {providerName && <p className="reserve-messenger-ai-provider">질문은 {providerName}에서 처리해요.</p>}
            <ChatComposer value={draft} onChange={conversation.setDraft} onSend={() => submit(conversation.ask)}
                onRestart={turns.at(-1)?.stopped ? () => submit(conversation.restart) : undefined}
                onCancel={conversation.cancel} cancelText="답변 중지"
                sending={Boolean(pendingId)} disabled={!canSend || clearing} maxLength={MAX_LENGTH}
                inputLabel="AI 도우미에게 질문" placeholder={canSend ? 'AI에 물어보기' : '지금은 이전 대화만 볼 수 있어요'} sendText="AI로 질문 보내기"
                modeControl={<FilterMenu value={effort} options={EFFORT_OPTIONS} onChange={conversation.setEffort}
                    placement="topRight" className="reserve-chat-effort" disabled={!canSend || clearing || Boolean(pendingId)}
                    aria-label={`답변 방식, ${EFFORT_OPTIONS.find(option => option.value === effort).label}`} />} />
        </div>
    </section>;
}

LocalAiAssistant.propTypes = {
    headingLevel: PropTypes.oneOf([1, 2]).isRequired,
    memberId: PropTypes.oneOfType([PropTypes.number, PropTypes.string]).isRequired,
    canSend: PropTypes.bool.isRequired,
    providerName: PropTypes.string,
    onBack: PropTypes.func.isRequired,
};
