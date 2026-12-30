import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type chatService from '../services/chatService';
import useAuthStore from '../store/useAuthStore';
import { httpStatusOf } from '../utils/listErrorMessage';

// ChatService의 증분 조회 한도와 맞춘다. 가득 찬 배치는 이어받기를 마칠 때까지 읽음을 보류한다.
const POLL_BATCH_SIZE = 50;
const QUIET_POLL_MS = 16_000;
const UNFOCUSED_POLL_MS = 30_000;
const MAX_FAILURE_DELAY_MS = 60_000;

type ServerThread = Awaited<ReturnType<typeof chatService.getSupport>>;
type ServerMessage = ServerThread['messages'][number];
type Thread = Pick<ServerThread, 'roomId' | 'messages' | 'viewerRole'> & Partial<ServerThread>;
type MessageChange = Pick<ServerMessage, 'id'> & Partial<ServerMessage>;
type DisplayMessage = MessageChange & {
    localSendId?: string | null; localAttachment?: File | null; pending?: boolean;
};
type PendingMessage = {
    id: number; content: string; localAttachment: File | null; senderRole: string;
    clientMessageId: string; localSendId: string; createdAt: string; pending: boolean; replyToMessageId?: number;
};
type Posting = { pending: PendingMessage; receipt: ServerMessage | null };
type Retry = { content: string; attachment: File | null; clientMessageId: string; replyToMessageId?: number };
type ThreadScope = { key: string | null; sessionRevision: number };
type ActiveThread = {
    scope: ThreadScope; sending: boolean; ready: boolean; invalidated: boolean; accessDenied?: boolean;
    pollAfterId: number; changeRevision: number; hiddenCursor: number; catchingUp: boolean; pendingPolled: boolean;
    requestController?: AbortController | null; posting?: Posting | null; pollInFlight?: boolean;
    retryAt?: number; failures?: number; resumePoll?: (() => void) | null;
};
type HistorySnapshot = { active: ActiveThread; changeRevision: number; hiddenCursor: number };
type SendMessage = (roomId: number, content: string, clientMessageId: string, attachment?: File | null,
    config?: { signal?: AbortSignal }, replyToMessageId?: number) => Promise<ServerMessage>;
type PollResult = { caughtUp: boolean; readThroughId: number };
type ChatThreadOptions = {
    threadKey: ThreadScope['key']; myRole: string; load: () => Promise<Thread>;
    poll: typeof chatService.pollRoom; pollChanges?: typeof chatService.pollRetractions;
    send: SendMessage; cancellable?: boolean; pollMs?: number;
    onLoaded?: (thread: Thread) => void; onSent?: (message: ServerMessage) => void;
    onPolled?: (roomId: number, messages: ServerMessage[], result: PollResult) => boolean | void | Promise<boolean | void>;
    onChanged?: () => void; onError?: (text: string) => void;
};

/*
 * 대화 조회·폴링·전송을 공유한다. 조회 성공만 커서를 전진시키며 전송 응답은 미조회 메시지를 건너뛰지 않는다. 실패한 입력의 복원은 호출부가 맡는다.
 */

// 전송 응답과 폴링 중 먼저 온 쪽이 임시 행의 화면 키를 이어받는다.
const mergeById = (prev: DisplayMessage[], incoming: ServerMessage[], pending: PendingMessage | null, receipt?: ServerMessage) => {
    if (!pending && !incoming?.length) return prev;
    const existing = pending && prev.some(message => message.id === pending.id)
        ? prev.filter(message => message.id !== pending.id) : prev;
    const seen = new Set(existing.map(message => message.id));
    const add = (incoming ?? []).filter(message => message && !seen.has(message.id))
        .map(message => message === receipt && pending ? { ...message, localSendId: pending.localSendId } : message);
    return add.length ? [...existing, ...add].sort((first, second) => {
        if (first.id > 0 && second.id > 0) return first.id - second.id;
        if (first.id > 0) return -1;
        if (second.id > 0) return 1;
        return 0;
    }) : existing;
};

const newestServerId = (messages: ServerMessage[], cursor = 0) => (messages ?? []).reduce(
    (latest, message) => message?.id > latest ? message.id : latest, cursor,
);

const prependById = (prev: DisplayMessage[], incoming: ServerMessage[]) => {
    if (!incoming || incoming.length === 0) return prev;
    const seen = new Set(prev.map((m) => m.id));
    const add = incoming.filter((m) => m && !seen.has(m.id));
    return add.length ? [...add, ...prev] : prev;
};

// 취소 이벤트는 이미 표시된 메시지만 갱신한다. 옛 메시지를 대화 끝에 추가하지 않는다.
const applyChanges = (previous: DisplayMessage[], incoming: MessageChange[]) => {
    if (!incoming?.length) return previous;
    const changes = new Map(incoming.map(message => [message.id, message]));
    let changed = false;
    const next = previous.map(message => {
        const update = changes.get(message.id);
        if (!update || message.hidden || (message.retracted && update.retracted
            && message.expired === update.expired && !update.hidden)) return message;
        changed = true;
        const merged = { ...message, ...update };
        if (update.hidden) return withoutHiddenContent(merged);
        return update.retracted || update.expired ? { ...merged, ...CLEARED_REFERENCES } : merged;
    });
    return changed ? next : previous;
};

const CLEARED_REFERENCES = { replyToMessageId: null, imageUrl: null,
    imageThumbnailUrl: null, imageOriginalFilename: null, imageWidth: null, imageHeight: null,
    fileUrl: null, fileName: null, fileBytes: null };
const withoutHiddenContent = (message: DisplayMessage) => ({ ...message, ...CLEARED_REFERENCES, hidden: true, content: null, canRetract: false });

// 개인 삭제도 읽음·페이지 커서의 ID는 보존한다. 이미 삭제한 내용을 낡은 응답으로 복구하지 않는다.
const applyHidden = (previous: DisplayMessage[], ids: number[]) => {
    if (!ids?.length) return previous;
    const hidden = new Set(ids);
    let changed = false;
    const next = previous.map(message => {
        if (message.hidden || !hidden.has(message.id)) return message;
        changed = true;
        return withoutHiddenContent(message);
    });
    return changed ? next : previous;
};

export const newClientMessageId = (): string | null => {
    if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
    if (!globalThis.crypto?.getRandomValues) return null;
    return Array.from(globalThis.crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
};

// 같은 본문·첨부를 다시 보내면 직전 식별자를 재사용한다.
const reuseOrNewClientMessageId = (retry: Retry | null, text: string, attachment: File | null,
    requestedId?: string | null, replyToMessageId?: number) => (
    retry?.content === text && retry?.attachment === attachment && retry?.replyToMessageId === replyToMessageId
        ? retry.clientMessageId
        : requestedId || newClientMessageId()
);

// 중단 가능하면 signal 을, 사진이 있으면 첨부까지 넘긴다(없는 인자는 넘기지 않는다).
const callSend = (send: SendMessage, controller: AbortController | null, roomId: number, text: string,
    clientMessageId: string, attachment: File | null, replyToMessageId?: number) => {
    if (replyToMessageId) return send(roomId, text, clientMessageId, attachment, { signal: controller?.signal }, replyToMessageId);
    if (controller) return send(roomId, text, clientMessageId, attachment, { signal: controller.signal });
    if (attachment) return send(roomId, text, clientMessageId, attachment);
    return send(roomId, text, clientMessageId);
};

// 429는 전송 속도 제한으로 안내한다.

const sendFailureText = (error: unknown, controller: AbortController | null) => {
    if (controller?.signal.aborted) return '전송 요청을 중단했어요. 서버에 도착했을 수 있으니 대화를 확인해주세요.';
    const failure = error as { status?: unknown; response?: { status?: unknown } } | null;
    if ((failure?.status ?? failure?.response?.status) === 429) return '조금 천천히 보내주세요.';
    return '전송하지 못했어요. 잠시 후 다시 시도해주세요.';
};

// threadKey가 null이면 조회를 멈춘다. onPolled가 false를 반환하면 다음 성공 조회에서 다시 알린다.
export default function useChatThread({
    threadKey, myRole: fallbackRole,
    load, poll, send, pollChanges, cancellable = false,
    onLoaded, onSent, onPolled, onChanged, onError,
    pollMs = 4000,
}: ChatThreadOptions) {
    const sessionRevision: number = useAuthStore(state => state.sessionRevision);
    const [messages, setMessages] = useState<DisplayMessage[]>([]);
    const [roomId, setRoomId] = useState<number | null>(null);
    const [sending, setSending] = useState(false);
    const [thread, setThread] = useState<(Thread & { thumbnailReadStartedAt: number }) | null>(null);
    const myRole = thread?.type === 'DIRECT' ? thread.viewerRole : fallbackRole;
    const [loading, setLoading] = useState(threadKey != null);
    const [loadError, setLoadError] = useState(false);
    const [reloadRevision, setReloadRevision] = useState(0);

    /*
     * 대화가 바뀐 렌더에서 이전 내용을 즉시 비워 다른 방에 노출하지 않는다.
     */
    const [scope, setScope] = useState(() => ({ key: threadKey, sessionRevision }));
    if (threadKey !== scope.key || sessionRevision !== scope.sessionRevision) {
        setScope({ key: threadKey, sessionRevision });
        setMessages([]);
        setRoomId(null);
        setSending(false);
        setThread(null);
        setLoading(threadKey != null);
        setLoadError(false);
    }

    // A → B → A와 같은 방 재조회에서도 이전 응답을 재사용하지 않는다.
    const activeRef = useRef<ActiveThread | null>(null);
    const opening = useRef<{ scope: ThreadScope; revision: number; load: ChatThreadOptions['load'];
        started: number; result: Promise<Thread> } | null>(null);
    const nextPendingId = useRef(-1);
    // 응답을 받지 못한 전송은 서버에 저장됐을 수도 있다. 같은 본문을 다시 누르면
    // 같은 식별자를 보내 서버가 기존 한 줄을 돌려주게 한다.
    const retryRef = useRef<Retry | null>(null);
    useLayoutEffect(() => {
        const active: ActiveThread = { scope, sending: false, ready: false, invalidated: false, pollAfterId: 0, changeRevision: 0,
            hiddenCursor: 0, catchingUp: false, pendingPolled: false };
        activeRef.current = active;
        return () => {
            active.requestController?.abort();
            if (activeRef.current === active) activeRef.current = null;
        };
    }, [scope, reloadRevision]);
    // 같은 방 재조회는 응답 유실 재시도의 식별자를 지우지 않는다.
    useLayoutEffect(() => {
        retryRef.current = null;
    }, [scope]);

    // 최초 로드 — 이 호출이 곧 읽음 처리다. 별도 API 로 두면 화면이 부르는 걸 잊는 순간
    // 배지가 영영 안 사라진다.
    useEffect(() => {
        if (threadKey == null) return undefined;
        let cancelled = false;
        const active = activeRef.current;
        if (!active || active.accessDenied) return undefined;
        // 열기 요청은 읽음도 처리해요. 같은 진입에서 효과가 재실행되면 진행 중인 요청만 공유해요.
        let request = opening.current;
        if (!request || request.scope !== scope || request.revision !== reloadRevision || request.load !== load) {
            request = { scope, revision: reloadRevision, load, started: Date.now(), result: load() };
            opening.current = request;
        }
        const thumbnailReadStartedAt = request.started;
        request.result
            .then((res) => {
                if (cancelled || activeRef.current !== active || active?.invalidated || active?.accessDenied) return;
                active.pollAfterId = newestServerId(res?.messages);
                active.ready = true;
                setRoomId(res?.roomId ?? null);
                setMessages(res?.messages ?? []);
                setThread(res ? { ...res, thumbnailReadStartedAt } : null);
                setLoading(false);
                setLoadError(false);
                onLoaded?.(res);
            })
            .catch(() => {
                if (cancelled || activeRef.current !== active || active?.invalidated || active?.accessDenied) return;
                active.ready = false;
                setLoading(false);
                setLoadError(true);
                onError?.('대화를 불러오지 못했어요.');
            })
            .finally(() => {
                if (opening.current === request) opening.current = null;
            });
        return () => { cancelled = true; };
    }, [threadKey, scope, load, onLoaded, onError, reloadRevision]);

    // 메시지 배열이 바뀌어도 폴링 주기를 재시작하지 않는다.
    useEffect(() => {
        const active = activeRef.current;
        if (threadKey == null || roomId == null || loading || loadError || !active?.ready) return undefined;
        let alive = true, timer: ReturnType<typeof setTimeout> | undefined;
        let idleDelay = pollMs;
        const sameScope = () => activeRef.current === active && !active.invalidated && active.ready
            && useAuthStore.getState().sessionRevision === scope.sessionRevision;
        const current = () => alive && sameScope();
        const available = () => document.visibilityState !== 'hidden' && navigator.onLine !== false;

        const schedule = (delay: number) => {
            clearTimeout(timer);
            if (!current() || !available()) return;
            const wait = Math.max(delay, (active.retryAt ?? 0) - Date.now());
            timer = setTimeout(tick, Math.min(wait, 2_147_483_647));
        };
        const fail = (error: unknown) => {
            const status = httpStatusOf(error);
            if (status != null && [401, 403, 404, 410].includes(status)) {
                // 권한이 사라진 대화의 본문·첨부·늦은 전송 응답은 재로그인이나 명시적 재조회 전까지 폐기한다.
                active.accessDenied = true;
                active.ready = false;
                active.posting = null;
                retryRef.current = null;
                active.requestController?.abort();
                setThread(null);
                setMessages([]);
                setRoomId(null);
                setSending(false);
                setLoadError(true);
                return;
            }
            active.failures = Math.min((active.failures ?? 0) + 1, 8);
            const fallback = Math.min(Math.max(MAX_FAILURE_DELAY_MS, pollMs), pollMs * 2 ** active.failures);
            const serverDelay = Number((error as { retryAfterSeconds?: unknown } | null)?.retryAfterSeconds) * 1000;
            active.retryAt = Date.now() + Math.max(fallback, Number.isFinite(serverDelay) ? serverDelay : 0);
        };

        const tick = async () => {
            if (!current() || !available() || active.pollInFlight) return;
            if (Date.now() < (active.retryAt ?? 0)) { schedule(0); return; }
            clearTimeout(timer);
            active.pollInFlight = true;
            try {
                // 전송 응답의 높은 ID 대신, 실제로 이어받은 배치의 마지막 ID를 사용한다.
                const fresh = await poll(roomId, active.pollAfterId);
                if (!current()) return;
                let changed = Boolean(fresh?.length);
                active.pollAfterId = newestServerId(fresh, active.pollAfterId);
                const posting = active.posting;
                const receipt = posting ? fresh?.find(message => message?.canRetract === true && message.id > 0
                    && message.senderRole === myRole && message.clientMessageId === posting.pending.clientMessageId) : undefined;
                if (posting && receipt) posting.receipt = receipt;
                setMessages(previous => mergeById(previous, fresh, posting && receipt ? posting.pending : null, receipt));
                const wasCatchingUp = active.catchingUp;
                const caughtUp = (fresh?.length ?? 0) < POLL_BATCH_SIZE;
                active.catchingUp = !caughtUp;
                // 정확히 50건으로 끝난 경우 다음 빈 응답에서도 읽음 완료를 알린다.
                if (changed || wasCatchingUp || active.pendingPolled) {
                    active.pendingPolled = true;
                    let handled;
                    try { handled = await onPolled?.(roomId, fresh ?? [], { caughtUp, readThroughId: active.pollAfterId }); }
                    catch { handled = false; }
                    if (!current()) return;
                    active.pendingPolled = handled === false;
                }
                // 메시지를 먼저 병합한 뒤 같은 ID의 숨김·취소 커서를 진행한다.
                if (pollChanges && available()) {
                    const changes = await pollChanges(roomId, active.changeRevision, active.hiddenCursor);
                    if (!current()) return;
                    setMessages(previous => applyHidden(applyChanges(previous, changes?.messages), changes?.hiddenMessageIds));
                    active.changeRevision = changes?.nextRevision ?? active.changeRevision;
                    active.hiddenCursor = changes?.nextHiddenId ?? active.hiddenCursor;
                    if (changes?.messages?.length || changes?.hiddenMessageIds?.length) { changed = true; onChanged?.(); }
                    changed ||= Boolean(changes?.hasMore);
                }
                active.failures = 0;
                active.retryAt = 0;
                idleDelay = changed ? pollMs : Math.min(Math.max(QUIET_POLL_MS, pollMs), idleDelay * 2);
            } catch (error) {
                if (sameScope()) fail(error);
            } finally {
                active.pollInFlight = false;
                if (current()) schedule(document.hasFocus() ? idleDelay : Math.max(idleDelay, UNFOCUSED_POLL_MS));
                else active.resumePoll?.();
            }
        };

        const onWake = () => { idleDelay = pollMs; if (available()) tick(); else clearTimeout(timer); };
        const onBlur = () => schedule(Math.max(idleDelay, UNFOCUSED_POLL_MS));
        active.resumePoll = onWake;
        tick();
        window.addEventListener('focus', onWake);
        window.addEventListener('blur', onBlur);
        window.addEventListener('online', onWake);
        window.addEventListener('offline', onWake);
        document.addEventListener('visibilitychange', onWake);

        return () => {
            alive = false;
            if (active.resumePoll === onWake) active.resumePoll = null;
            clearTimeout(timer);
            window.removeEventListener('focus', onWake);
            window.removeEventListener('blur', onBlur);
            window.removeEventListener('online', onWake);
            window.removeEventListener('offline', onWake);
            document.removeEventListener('visibilitychange', onWake);
        };
    }, [threadKey, scope, roomId, loading, loadError, myRole, poll, pollChanges, pollMs, onPolled, onChanged]);

    // 전체 첨부를 먼저 표시하고, 서버에 확인된 개수만 반환한다. 대화가 바뀐 응답은 버린다.
    const sendQueue = useCallback(async (content: string, attachments: File[], requestedId?: string | null, replyToMessageId?: number) => {
        const text = String(content ?? '').trim();
        const active = activeRef.current;
        const isCurrent = () => activeRef.current === active && active?.scope === scope && active.ready && !active.invalidated
            && useAuthStore.getState().sessionRevision === scope.sessionRevision;
        if (active?.scope !== scope || useAuthStore.getState().sessionRevision !== scope.sessionRevision) return null;
        if ((!text && !attachments.length) || active.sending || active.invalidated || roomId == null || !active.ready) return 0;
        const batch = attachments.length > 1 ? newClientMessageId() : null;
        const createdAt = new Date().toISOString();
        const queue = (attachments.length ? attachments : [null]).map((attachment, index) => {
            const caption = index === 0 ? text : '';
            const groupedId = batch ? `attachments_${batch}_${index}` : requestedId;
            const targetId = index === 0 ? replyToMessageId : undefined;
            const clientMessageId = reuseOrNewClientMessageId(index === 0 ? retryRef.current : null, caption, attachment, groupedId, targetId);
            return { id: nextPendingId.current--, content: caption, localAttachment: attachment, senderRole: myRole,
                clientMessageId, localSendId: clientMessageId, createdAt, pending: true, ...(targetId ? { replyToMessageId: targetId } : {}) };
        });
        if (!queue.every((entry): entry is PendingMessage => Boolean(entry.clientMessageId))) {
            onError?.('안전한 연결에서 다시 시도해주세요.'); return 0;
        }
        active.sending = true;
        const controller = cancellable ? new AbortController() : null;
        active.requestController = controller;
        setSending(true);
        setMessages(previous => [...previous, ...queue]);
        let confirmed = 0;
        try {
            for (const pending of queue) {
                if (!isCurrent()) return null;
                controller?.signal.throwIfAborted();
                const { content: caption, localAttachment: attachment, clientMessageId } = pending;
                const posting: Posting = { pending, receipt: null };
                active.posting = posting;
                retryRef.current = { content: caption, attachment, clientMessageId, replyToMessageId: pending.replyToMessageId };
                let sent: ServerMessage;
                try {
                    sent = await callSend(send, controller, roomId, caption, clientMessageId, attachment, pending.replyToMessageId);
                    if (!(sent?.id > 0)) throw new Error('Missing message acknowledgement');
                } catch (error) {
                    if (!posting.receipt) throw error;
                    sent = posting.receipt;
                }
                if (!isCurrent()) return null;
                active.posting = null;
                setMessages(previous => mergeById(previous, [sent], pending, sent));
                retryRef.current = null;
                confirmed += 1;
                onSent?.(sent);
            }
            return confirmed;
        } catch (e) {
            if (!isCurrent()) return null;
            const incomplete = new Set(queue.slice(confirmed).map(message => message.id));
            setMessages(previous => previous.filter(message => !incomplete.has(message.id)));
            onError?.(sendFailureText(e, controller));
            return confirmed;
        } finally {
            if (isCurrent()) {
                active.sending = false;
                active.posting = null;
                active.requestController = null;
                setSending(false);
            }
        }
    }, [send, scope, roomId, myRole, onSent, onError, cancellable]);

    const submit = useCallback(async (content: string, attachment: File | null = null, requestedId?: string | null) => {
        const confirmed = await sendQueue(content, attachment ? [attachment] : [], requestedId);
        return confirmed === null ? null : confirmed === 1;
    }, [sendQueue]);

    const cancelSend = useCallback(() => {
        activeRef.current?.requestController?.abort();
    }, []);

    const updateMessage = useCallback((message: MessageChange | null) => {
        if (activeRef.current?.scope !== scope || activeRef.current.invalidated) return;
        setMessages(previous => applyChanges(previous, message ? [message] : []));
        if (message) onChanged?.();
    }, [scope, onChanged]);

    const reload = useCallback(() => {
        const active = activeRef.current;
        if (threadKey == null || active?.scope !== scope || active.invalidated) return;
        // 다음 커밋 전 도착한 이전 응답과 같은 tick의 전송도 즉시 차단한다.
        active.ready = false;
        active.invalidated = true;
        setSending(false);
        setLoading(true);
        setLoadError(false);
        setReloadRevision((value) => value + 1);
    }, [threadKey, scope]);

    const forgetHistory = useCallback(() => {
        if (activeRef.current?.scope !== scope) return;
        setMessages([]);
        setThread(current => current && { ...current, messages: [], hasOlderMessages: false, nextBeforeId: null });
    }, [scope]);

    const captureHistory = useCallback(() => {
        const active = activeRef.current;
        if (!active || active.scope !== scope || !active.ready || active.invalidated) return null;
        return { active, changeRevision: active.changeRevision, hiddenCursor: active.hiddenCursor };
    }, [scope]);

    const prepend = useCallback((olderMessages: ServerMessage[], snapshot?: HistorySnapshot | null) => {
        const active = activeRef.current;
        if (!active || active.scope !== scope || !active.ready || active.invalidated) return false;
        // 조회 사이 취소 커서가 진행했다면 오래된 원문을 붙이지 않고 호출부가 재조회한다.
        if (snapshot !== undefined && (!snapshot || snapshot.active !== active
            || snapshot.changeRevision !== active.changeRevision || snapshot.hiddenCursor !== active.hiddenCursor)) return false;
        setMessages((prev) => prependById(prev, olderMessages));
        return true;
    }, [scope]);

    return {
        messages, roomId, thread, loading, loadError, sending,
        send: submit, sendAttachments: sendQueue, reload, forgetHistory, prepend, captureHistory, cancelSend, updateMessage,
    };
}
