import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { chatAttachmentKind } from '../utils/chatAttachments';
import useAuthStore from '../store/useAuthStore';
import { httpStatusOf } from '../utils/listErrorMessage';

// ChatService의 증분 조회 한도와 맞춘다. 가득 찬 배치는 이어받기를 마칠 때까지 읽음을 보류한다.
const POLL_BATCH_SIZE = 50;
const QUIET_POLL_MS = 16_000;
const UNFOCUSED_POLL_MS = 30_000;
const MAX_FAILURE_DELAY_MS = 60_000;

/*
 * 대화 조회·폴링·전송을 공유한다. 조회 성공만 커서를 전진시키며 전송 응답은 미조회 메시지를 건너뛰지 않는다. 실패한 입력의 복원은 호출부가 맡는다.
 */

/** 서버 id 기준 병합. 이미 있는 id 는 버린다. 새 것이 없으면 **같은 배열을 그대로** 돌려준다. */
const mergeById = (prev, incoming) => {
    if (!incoming || incoming.length === 0) return prev;
    const seen = new Set(prev.map((m) => m.id));
    const add = incoming.filter((m) => m && !seen.has(m.id));
    // 참조를 유지하는 게 중요하다 — 매번 새 배열을 만들면 스크롤 이펙트가 헛돈다.
    return add.length ? [...prev, ...add].sort((first, second) => {
        if (first.id > 0 && second.id > 0) return first.id - second.id;
        if (first.id > 0) return -1;
        if (second.id > 0) return 1;
        return 0;
    }) : prev;
};

const newestServerId = (messages, cursor = 0) => (messages ?? []).reduce(
    (latest, message) => message?.id > latest ? message.id : latest, cursor,
);

const prependById = (prev, incoming) => {
    if (!incoming || incoming.length === 0) return prev;
    const seen = new Set(prev.map((m) => m.id));
    const add = incoming.filter((m) => m && !seen.has(m.id));
    return add.length ? [...add, ...prev] : prev;
};

// 취소 이벤트는 이미 표시된 메시지만 갱신한다. 옛 메시지를 대화 끝에 추가하지 않는다.
const applyChanges = (previous, incoming) => {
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
        return update.retracted || update.expired ? { ...merged, ...CLEARED_ATTACHMENTS } : merged;
    });
    return changed ? next : previous;
};

const CLEARED_ATTACHMENTS = { imageUrl: null,
    imageThumbnailUrl: null, imageOriginalFilename: null, imageWidth: null, imageHeight: null,
    fileUrl: null, fileName: null, fileBytes: null };
const withoutHiddenContent = message => ({ ...message, ...CLEARED_ATTACHMENTS, hidden: true, content: null, canRetract: false });

// 개인 삭제도 읽음·페이지 커서의 ID는 보존한다. 이미 삭제한 내용을 낡은 응답으로 복구하지 않는다.
const applyHidden = (previous, ids) => {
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

export const newClientMessageId = () => {
    if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
    if (!globalThis.crypto?.getRandomValues) return null;
    return Array.from(globalThis.crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
};

// 같은 본문·첨부를 다시 보내면 직전 식별자를 재사용한다.
const reuseOrNewClientMessageId = (retry, text, attachment, requestedId) => (
    retry?.content === text && retry?.attachment === attachment
        ? retry.clientMessageId
        : requestedId || newClientMessageId()
);

// 중단 가능하면 signal 을, 사진이 있으면 첨부까지 넘긴다(없는 인자는 넘기지 않는다).
const callSend = (send, controller, roomId, text, clientMessageId, attachment) => {
    if (controller) return send(roomId, text, clientMessageId, attachment, { signal: controller.signal });
    if (attachment) return send(roomId, text, clientMessageId, attachment);
    return send(roomId, text, clientMessageId);
};

// 429는 전송 속도 제한으로 안내한다.

const sendFailureText = (error, controller) => {
    if (controller?.signal.aborted) return '전송 요청을 중단했어요. 서버에 도착했을 수 있으니 대화를 확인해주세요.';
    if ((error?.status ?? error?.response?.status) === 429) return '조금 천천히 보내주세요.';
    return '전송하지 못했어요. 잠시 후 다시 시도해주세요.';
};

/**
 * @param {object}   o
 * @param {*}        o.threadKey 어느 대화인가. 이 값이 바뀌면 목록을 즉시 비우고 다시 불러온다.
 *                               `null` 이면 아무것도 하지 않는다(패널이 닫혀 있음 / 방 미선택).
 * @param {string}   o.myRole    내가 보낸 것으로 볼 senderRole ('MEMBER' | 'ADMIN' | 'OWNER')
 * @param {Function} o.load      () => Promise<{ messages, roomId }>   최초 1회. 읽음 처리도 겸한다
 * @param {Function} o.poll      (roomId, afterId) => Promise<message[]>
 * @param {Function} o.send      (roomId, content, clientMessageId) => Promise<message>
 * @param {Function} [o.onLoaded] 최초 로드 성공 후 (배지 무효화 등)
 * @param {Function} [o.onSent]   전송 성공 후 (목록 갱신 등)
 * @param {Function} [o.onPolled] (roomId, messages, { caughtUp, readThroughId }) 동기·비동기 false 반환 시 다음 성공 조회에서 재알림
 * @param {Function} [o.onError]  사용자에게 알릴 실패
 * @param {number}   [o.pollMs]
 */
export default function useChatThread({
    threadKey, myRole: fallbackRole,
    load, poll, send, pollChanges, cancellable = false,
    onLoaded, onSent, onPolled, onChanged, onError,
    pollMs = 4000,
}) {
    const sessionRevision = useAuthStore(state => state.sessionRevision);
    const [messages, setMessages] = useState([]);
    const [roomId, setRoomId] = useState(null);
    const [sending, setSending] = useState(false);
    const [thread, setThread] = useState(null);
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
    const activeRef = useRef(/** @type {{ scope: typeof scope, sending: boolean, ready: boolean, invalidated: boolean, pollAfterId: number, changeRevision: number, catchingUp: boolean, pendingPolled: boolean, hiddenCursor: number, requestController?: AbortController | null, pollInFlight?: boolean, accessDenied?: boolean, retryAt?: number, failures?: number, resumePoll?: (() => void) | null } | null} */ (null));
    // 응답을 받지 못한 전송은 서버에 저장됐을 수도 있다. 같은 본문을 다시 누르면
    // 같은 식별자를 보내 서버가 기존 한 줄을 돌려주게 한다.
    const retryRef = useRef(null);
    useLayoutEffect(() => {
        const active = { scope, sending: false, ready: false, invalidated: false, pollAfterId: 0, changeRevision: 0,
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
        if (active?.accessDenied) return undefined;
        const thumbnailReadStartedAt = Date.now();
        load()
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
            });
        return () => { cancelled = true; };
    }, [threadKey, scope, load, onLoaded, onError, reloadRevision]);

    // 메시지 배열이 바뀌어도 폴링 주기를 재시작하지 않는다.
    useEffect(() => {
        const active = activeRef.current;
        if (threadKey == null || roomId == null || loading || loadError || !active?.ready) return undefined;
        let alive = true, timer;
        let idleDelay = pollMs;
        const sameScope = () => activeRef.current === active && !active.invalidated && active.ready
            && useAuthStore.getState().sessionRevision === scope.sessionRevision;
        const current = () => alive && sameScope();
        const available = () => document.visibilityState !== 'hidden' && navigator.onLine !== false;

        const schedule = delay => {
            clearTimeout(timer);
            if (!current() || !available()) return;
            const wait = Math.max(delay, (active.retryAt ?? 0) - Date.now());
            timer = setTimeout(tick, Math.min(wait, 2_147_483_647));
        };
        const fail = error => {
            const status = httpStatusOf(error);
            if ([401, 403, 404, 410].includes(status)) {
                // 권한이 사라진 대화의 본문·첨부·늦은 전송 응답은 재로그인이나 명시적 재조회 전까지 폐기한다.
                active.accessDenied = true;
                active.ready = false;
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
            const serverDelay = Number(error?.retryAfterSeconds) * 1000;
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
                setMessages(previous => mergeById(previous, fresh));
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
    }, [threadKey, scope, roomId, loading, loadError, poll, pollChanges, pollMs, onPolled, onChanged]);

    /**
     * 전송. 성공하면 서버가 돌려준 것으로 임시 말풍선을 **대체**한다.
     * 그 사이 폴링이 같은 메시지를 이미 붙였다면 임시 것만 걷어낸다(중복 방지).
     *
     * @returns {Promise<boolean|null>} false만 현재 대화 실패다. null은 대화 전환/언마운트로 무시할 응답이다
     */
    const submit = useCallback(async (content, attachment = null, requestedId) => {
        const text = String(content ?? '').trim();
        const active = activeRef.current;
        if (active?.scope !== scope) return null;
        if ((!text && !attachment) || active.sending || roomId == null || !active.ready || active.invalidated) return false;
        const clientMessageId = reuseOrNewClientMessageId(retryRef.current, text, attachment, requestedId);
        if (!clientMessageId) { onError?.('안전한 연결에서 다시 시도해주세요.'); return false; }
        active.sending = true;
        const controller = cancellable ? new AbortController() : null;
        active.requestController = controller;
        retryRef.current = { content: text, attachment, clientMessageId };

        const tempId = -Date.now();
        setSending(true);
        setMessages((prev) => [...prev, {
            id: tempId,
            content: text || (attachment ? (chatAttachmentKind(attachment) === 'document' ? '파일 전송 중' : '사진 전송 중') : ''),
            senderRole: myRole,
            clientMessageId,
            localSendId: clientMessageId,
            createdAt: new Date().toISOString(),
            pending: true,
        }]);

        try {
            const sent = await callSend(send, controller, roomId, text, clientMessageId, attachment);
            if (activeRef.current !== active || active.invalidated || !active.ready) return null;
            // 전송 응답으로 교체해도 처음 그린 말풍선의 화면 키를 유지한다.
            setMessages((prev) => mergeById(
                prev.filter((m) => m.id !== tempId),
                sent ? [{ ...sent, localSendId: clientMessageId }] : [],
            ));
            if (retryRef.current?.clientMessageId === clientMessageId) retryRef.current = null;
            onSent?.(sent);
            return true;
        } catch (e) {
            if (activeRef.current !== active || active.invalidated || !active.ready) return null;
            setMessages((prev) => prev.filter((m) => m.id !== tempId));
            onError?.(sendFailureText(e, controller));
            return false;
        } finally {
            if (activeRef.current === active && !active.invalidated && active.ready) {
                active.sending = false;
                active.requestController = null;
                setSending(false);
            }
        }
    }, [send, scope, roomId, myRole, onSent, onError, cancellable]);

    const cancelSend = useCallback(() => {
        activeRef.current?.requestController?.abort();
    }, []);

    const updateMessage = useCallback(message => {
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

    const captureHistory = useCallback(() => {
        const active = activeRef.current;
        if (!active || active.scope !== scope || !active.ready || active.invalidated) return null;
        return { active, changeRevision: active.changeRevision, hiddenCursor: active.hiddenCursor };
    }, [scope]);

    const prepend = useCallback((olderMessages, snapshot) => {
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
        send: submit, reload, prepend, captureHistory, cancelSend, updateMessage,
    };
}
