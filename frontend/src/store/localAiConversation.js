import { createStore } from 'zustand/vanilla';
import api from '../api/axios';
import { streamLocalAiTurn } from '../api/localAiStream';
import { newClientMessageId } from '../hooks/useChatThread';
import { deleteAiHistory, persistableAiTurn, readAiHistory, threadKey, writeAiSearchContext, writeAiTurn } from '../utils/localAiHistory';
import { normalizeStorePublicId } from '../utils/storePublicAddress';
import { readAiBookingDraft, readAiReservationAction } from '../utils/aiBookingDraft';
import { currentTask, planAssistantTask, recentResult } from '../utils/assistantTasks';
import { explainOnDevice } from '../utils/deviceText';
import useAuthStore from './useAuthStore';

const empty = {
    turns: [], draft: '', effort: 'medium', localOnly: false, historyLoading: true, hasOlder: false, loadingOlder: false,
    pendingId: null, phase: null, sentId: null, arrivedId: null, searchContext: null,
    error: '', storageWarning: false, clearing: false, appearanceGrant: null,
};
const efforts = ['low', 'medium', 'high'];
const MAX_PARTIAL_CHARS = 32_768;
const MAX_RESUME_CHARS = 2_000;
const SEARCH_CONTEXT_MS = 30 * 60_000;
const errorCopy = {
    400: '질문이나 대화 정보를 확인할 수 없어요. 새 대화에서 다시 보내주세요.',
    401: '로그인 시간이 지났어요. 다시 로그인해주세요.',
    403: 'AI 도우미를 사용할 권한을 확인할 수 없어요. 로그인한 계정을 확인해주세요.',
    404: 'AI 도우미를 찾을 수 없어요. 페이지를 새로고침해주세요.',
    409: '같은 요청을 이미 받았어요. 새로운 질문을 입력해주세요.',
    422: '답변 길이 한도에 도달했어요. 질문을 나눠서 보내주세요.',
    429: '사용 한도에 도달했어요. 잠시 후 다시 시도해주세요.',
    500: '서버에서 질문을 처리하지 못했어요. 잠시 후 다시 확인해주세요.',
    502: 'AI 도우미의 응답을 받지 못했어요. 잠시 후 다시 확인해주세요.',
    503: 'AI 도우미가 답변을 완료하지 못했어요. 잠시 후 다시 확인해주세요.',
    504: 'AI 답변을 기다리는 시간이 길어졌어요. 잠시 후 다시 확인해주세요.',
};
const rejectedBeforeAnswer = new Set([
    'LOCAL_BUSY', 'TURN_RATE', 'LOCAL_MINUTE', 'LOCAL_DAY', 'LOCAL_MONTH', 'PROVIDER_MINUTE', 'PROVIDER_DAY', 'PROVIDER_MONTH',
    'PROVIDER_RATE', 'PROVIDER_CREDITS', 'PROVIDER_QUOTA', 'PROVIDER_MAINTENANCE', 'PROVIDER_PAUSED', 'PROVIDER_REQUEST',
    'CREDIT_PAUSED', 'CREDIT_WINDOW_CLOSED', 'CREDIT_GRANT_LIMIT', 'LOCATION_PROTECTED',
]);
const knownReasons = new Set([
    ...rejectedBeforeAnswer, 'TURN_RUNNING', 'TURN_DUPLICATE', 'TURN_STOPPED',
    'CREDIT_FIVE_HOURS', 'CREDIT_WEEK', 'CREDIT_GRANT_UNAVAILABLE', 'LIMIT_UNAVAILABLE',
    'PROVIDER_UNAVAILABLE', 'PROVIDER_CONNECTION', 'PROVIDER_RESPONSE', 'MODEL_TIMEOUT',
]);
function chronological(left, right) {
    if (left.createdAt !== right.createdAt) return left.createdAt - right.createdAt;
    if (left.id === right.id) return 0;
    return left.id < right.id ? -1 : 1;
}
const sessions = new Map();
const pendingThreadRemovals = new Set();
let current;
export const memorySizes = { short: 2, balanced: 8, wide: 16 };
const speeds = ['normal', 'fast'];

function readOption(key, values, fallback) {
    try {
        const value = localStorage.getItem(key);
        return values.includes(value) ? value : fallback;
    } catch { return fallback; }
}

function readEffort(key) {
    try {
        const value = localStorage.getItem(key);
        return efforts.includes(value) ? value : empty.effort;
    } catch { return empty.effort; }
}

function previousContext(turns, localOnly = false) {
    const last = turns.findLast(turn => turn.answer && !turn.standalone && !turn.stopped && !turn.error);
    if (!last || last.answer.privateData || (last.localOnly && !localOnly)) return undefined;
    // 모델에 돌려줄 수 있는 공개 목록만 골라서 개인 예약 행과 이미지를 제외한다.
    const stores = last.answer.stores ?? [];
    const entries = [
        ...stores.map(store => [store.name, store.publicId].filter(Boolean).join(' · ')),
        ...(last.answer.posts ?? []).map(post => post.title),
        ...(last.answer.sources ?? []).map(source => source.title),
    ].filter(Boolean).slice(0, 5);
    // 조회 당시의 잔여 시간은 다음 답변의 근거로 재사용하지 않아요.
    const availabilityLookup = stores.some(store => store.availability);
    if (availabilityLookup && Date.now() - last.createdAt >= SEARCH_CONTEXT_MS) return undefined;
    const message = availabilityLookup
        ? '예약 가능 시간을 조회했어요.' : (last.answer.message ?? '').slice(0, entries.length ? 280 : 800);
    const answer = [message, ...entries].filter(Boolean).join('\n').slice(0, 800).trim();
    return answer ? { question: last.question.slice(0, 500), answer, ...(availabilityLookup && { availabilityLookup: true }) } : undefined;
}

// 로컬 답변 원문은 직전 문답을 보낼 때만 메모리에서 읽고 재시도용 저장 데이터에 넣지 않아요.
function localExplanationContext(turns, current) {
    const last = turns.findLast(item => chronological(item, current) < 0 && item.answer && !item.stopped && !item.error);
    if (!last?.answer.localExplanation || !last.answer.privateData || last.standalone) return undefined;
    return { question: last.question.slice(0, 500), answer: last.answer.message.slice(0, 500) };
}

function readSupportOffer(value) {
    if (!/^[0-9a-f-]{36}$/.test(value?.id ?? '') || !Number.isSafeInteger(value.expiresAt)) return null;
    return { id: value.id, expiresAt: value.expiresAt };
}

function normalizeSearchContext(value) {
    if (!value || typeof value !== 'object') return null;
    const context = {};
    const publicId = normalizeStorePublicId(value.storePublicId);
    if (publicId) context.storePublicId = publicId;
    for (const key of ['keyword', 'region']) {
        const text = typeof value[key] === 'string' ? value[key].trim().slice(0, 80) : '';
        if (text) context[key] = text;
    }
    if (typeof value.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value.date)) {
        const date = new Date(value.date + 'T00:00:00Z');
        if (Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value.date) context.date = value.date;
    }
    for (const key of ['fromTime', 'untilTime']) {
        if (typeof value[key] === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value[key])) context[key] = value[key];
    }
    if (Number.isInteger(value.guests) && value.guests > 0 && value.guests <= 2_147_483_647) context.guests = value.guests;
    return Object.keys(context).length ? context : null;
}

function createConversation(memberId, threadId) {
    const storageId = threadId === 'legacy' ? memberId : threadKey(memberId, threadId);
    const speedKey = `reserve:local-ai-speed:${memberId}`;
    const rangeKey = `reserve:local-ai-memory:${memberId}`;
    const preferences = () => ({
        speed: readOption(speedKey, speeds, 'normal'),
        memory: readOption(rangeKey, Object.keys(memorySizes), 'balanced'),
    });
    const effortKey = `reserve:local-ai-effort:${memberId}`;
    const contextKey = `reserve:local-ai-context:${memberId}`;
    let sessionContextPreference;
    function contextEnabled() {
        if (sessionContextPreference !== undefined) return sessionContextPreference;
        try { return localStorage.getItem(contextKey) !== 'false'; }
        catch { return false; }
    }
    const state = createStore(() => ({ ...empty, ...preferences(), effort: readEffort(effortKey), contextEnabled: contextEnabled() }));
    const unsaved = new Map();
    let active = true;
    let readVersion = 0;
    let editsDuringRead;
    let firstRead;
    let finishFirstRead;
    let deletedElsewhere;
    let olderCursor;
    let newestSaved;
    let extended = false;
    let pageGeneration = 0;
    let contextRevision = null;
    let contextExpiresAt = 0;
    let localContext = false;
    let flight;
    let stoppedAttempt;
    let retry;
    let restoredDraftId;
    let channel;

    function syncContextPreference(event) {
        if (![null, contextKey, rangeKey, speedKey, effortKey].includes(event.key)) return;
        try { if (event.storageArea !== localStorage) return; } catch { return; }
        sessionContextPreference = undefined;
        state.setState({ ...preferences(), effort: readEffort(effortKey), contextEnabled: contextEnabled(), appearanceGrant: null });
    }
    window.addEventListener('storage', syncContextPreference);

    function stopRequest(notifyServer = false) {
        const request = flight;
        flight = null;
        retry = null;
        globalThis.clearTimeout(request?.paintTimer);
        request?.controller.abort();
        if (notifyServer && request?.awaitingResponse) {
            return api.post(`/api/ai/turns/${request.requestId}/stop`, {}).catch(() => {});
        }
    }

    async function refresh(cleared = false) {
        const version = ++readVersion;
        const edits = new Map();
        editsDuringRead = edits;
        if (cleared) {
            state.setState({ appearanceGrant: null });
            deletedElsewhere = new Set(state.getState().turns.map(turn => turn.id));
            ++pageGeneration;
            extended = false;
            localContext = false;
        }
        const startingRevision = contextRevision;
        const checkedRequest = flight?.saved ? flight : null;
        let page;
        let readFailed = false;
        try {
            page = await readAiHistory(storageId, undefined, checkedRequest?.turn.id);
        } catch {
            if (!active || version !== readVersion) return;
            readFailed = true;
            const { turns, hasOlder } = state.getState();
            page = { turns: turns.filter(turn => !deletedElsewhere?.has(turn.id)), hasOlder: !deletedElsewhere && hasOlder };
        }
        if (!active || version !== readVersion) return;
        const view = state.getState();
        const changes = {};
        const merged = new Map(page.turns.map(turn => [turn.id, turn]));
        for (const turn of view.turns) {
            if (merged.has(turn.id) && (turn.answer?.privateData || turn.answer?.bookingDraft
                || turn.answer?.reservationOutcome || turn.answer?.supportOffer)) merged.set(turn.id, turn);
        }
        const oldest = page.turns[0];
        const contiguous = newestSaved && oldest && chronological(oldest, newestSaved) <= 0;
        if (!readFailed && !deletedElsewhere && (extended || view.loadingOlder) && page.hasOlder && contiguous) {
            for (const row of view.turns) if (chronological(row, oldest) < 0) merged.set(row.id, row);
        } else if (!readFailed || deletedElsewhere) {
            // 완전히 바뀐 최신 페이지와 이전 페이지 사이에 읽지 않은 기록이 끼면 새 커서부터 다시 잇는다.
            if ((extended || view.loadingOlder) && !contiguous) ++pageGeneration;
            extended = false;
            olderCursor = oldest;
            changes.hasOlder = page.hasOlder;
            if (deletedElsewhere || !contiguous) changes.loadingOlder = false;
        }
        if (!readFailed) newestSaved = page.turns.at(-1);
        const sameRequest = checkedRequest && flight === checkedRequest;
        if (sameRequest && page.activeExists === true) merged.set(flight.turn.id, flight.turn);
        const missingSavedRequest = !readFailed && sameRequest && page.activeExists === false;
        if (missingSavedRequest) merged.delete(flight.turn.id);
        if (deletedElsewhere) {
            for (const id of deletedElsewhere) {
                if (!merged.has(id)) unsaved.delete(id);
            }
        } else if (missingSavedRequest) {
            unsaved.delete(flight.turn.id);
        } else if (flight) {
            merged.set(flight.turn.id, flight.turn);
        }
        // 읽기 시작 뒤 이미 저장한 중지·완료 표시를 이전 스냅샷으로 되돌리지 않는다.
        for (const [id, turn] of edits) {
            if (!(deletedElsewhere?.has(id) && !merged.has(id)) && !(missingSavedRequest && flight.turn.id === id)) merged.set(id, turn);
        }
        editsDuringRead = null;
        for (const [id, turn] of unsaved) merged.set(id, turn);
        const { pendingId, storageWarning } = view;
        const pendingRemoved = pendingId && !merged.has(pendingId);
        if (pendingRemoved) stopRequest(Boolean(deletedElsewhere || missingSavedRequest));
        if (retry && !merged.has(retry.id)) retry = null;
        if (restoredDraftId && !merged.has(restoredDraftId)) {
            restoredDraftId = undefined;
            changes.draft = '';
        }
        if ((!readFailed || deletedElsewhere) && !localContext && contextRevision === startingRevision) {
            contextRevision = page.context?.revision ?? null;
            contextExpiresAt = page.context?.expiresAt ?? 0;
            changes.searchContext = contextExpiresAt > Date.now() ? normalizeSearchContext(page.context?.value) : null;
        }
        deletedElsewhere = null;
        state.setState({
            ...changes, turns: [...merged.values()].sort(chronological), historyLoading: false,
            ...(pendingRemoved ? { phase: null } : {}),
            pendingId: pendingRemoved ? null : pendingId, storageWarning: readFailed || (storageWarning && (unsaved.size > 0 || localContext)),
        });
        finishFirstRead?.();
    }

    async function loadOlder() {
        const { hasOlder, loadingOlder, clearing } = state.getState();
        if (!active || !hasOlder || loadingOlder || clearing || !olderCursor) return;
        const generation = pageGeneration;
        const before = olderCursor;
        state.setState({ loadingOlder: true });
        try {
            const page = await readAiHistory(storageId, { createdAt: before.createdAt, id: before.id });
            if (!active || generation !== pageGeneration) return;
            extended = true;
            olderCursor = page.turns[0] ?? before;
            const merged = new Map([...page.turns, ...state.getState().turns].map(turn => [turn.id, turn]));
            state.setState({ turns: [...merged.values()].sort(chronological), hasOlder: page.hasOlder });
        } catch {
            if (active && generation === pageGeneration) state.setState({ storageWarning: true });
        } finally {
            if (active && generation === pageGeneration) state.setState({ loadingOlder: false });
        }
    }

    async function saveContext(turnId, value, expectedRevision, memoryOnly) {
        if (!active || (expectedRevision !== undefined && contextRevision !== expectedRevision)) return;
        const revision = newClientMessageId();
        const normalized = normalizeSearchContext(value);
        const expiresAt = normalized ? Date.now() + SEARCH_CONTEXT_MS : 0;
        contextRevision = revision;
        contextExpiresAt = expiresAt;
        localContext = true;
        state.setState({ searchContext: normalized });
        if (memoryOnly) return;
        try {
            const saved = await writeAiSearchContext(storageId, turnId, { value: normalized, revision, expiresAt }, expectedRevision);
            if (!active || contextRevision !== revision) return;
            if (!saved && unsaved.has(turnId) && expectedRevision === undefined) {
                state.setState({ storageWarning: true });
                return;
            }
            localContext = false;
            if (saved) channel?.postMessage('changed');
            else void refresh();
        } catch {
            if (active && contextRevision === revision) state.setState({ storageWarning: true });
        }
    }

    function selectStore(store) {
        if (!active || state.getState().clearing || !contextEnabled()) return;
        const publicId = normalizeStorePublicId(store?.publicId);
        if (!publicId) return;
        const { turns, searchContext } = state.getState();
        const source = turns.findLast(turn => turn.answer?.stores?.includes(store))
            ?? turns.findLast(turn => turn.answer?.stores?.some(item => normalizeStorePublicId(item.publicId) === publicId));
        if (!source || source.standalone) return;
        const conditions = Object.hasOwn(source.answer, 'searchContext') ? source.answer.searchContext : searchContext;
        return saveContext(source.id, { ...conditions, storePublicId: publicId });
    }

    function restore() {
        if (!firstRead) {
            firstRead = new Promise(resolve => { finishFirstRead = resolve; });
            void refresh();
        }
        return firstRead;
    }

    function show(turn, changes) {
        unsaved.set(turn.id, turn);
        editsDuringRead?.set(turn.id, turn);
        state.setState(({ turns }) => {
            const index = turns.findIndex(item => item.id === turn.id);
            if (index < 0) return { ...changes, turns: [...turns, turn].sort(chronological) };
            const updated = [...turns];
            updated[index] = turn;
            return { ...changes, turns: updated };
        });
    }

    async function persist(turn, create, memoryOnly) {
        if (memoryOnly) return 'memory';
        try {
            const saved = await writeAiTurn(storageId, turn, create);
            if (active && unsaved.get(turn.id) === turn) {
                unsaved.delete(turn.id);
                if (saved) {
                    editsDuringRead?.set(turn.id, turn);
                    channel?.postMessage('changed');
                }
                else void refresh();
            }
            return saved ? 'saved' : 'removed';
        } catch {
            if (active && unsaved.has(turn.id)) state.setState({ storageWarning: true });
            return 'memory';
        }
    }

    async function cancel() {
        if (!active || !flight) return;
        const request = flight;
        const notification = stopRequest(true) ?? request.stopPending;
        request.stoppedTurn = { ...request.turn, stopped: true, partialText: request.partialText || request.turn.partialText || '' };
        stoppedAttempt = { request, notification };
        show(request.stoppedTurn, { pendingId: null, phase: null, arrivedId: null });
        // 생성 쓰기가 끝난 뒤 표시를 갱신해야 다른 탭이 지운 질문을 되살리지 않는다.
        const stored = await request.initialSave;
        const stopped = request.stoppedTurn;
        if (!active || unsaved.get(stopped.id) !== stopped) return;
        if (stored === 'saved') await persist(stopped, false, false);
        else if (stored === 'removed') {
            unsaved.delete(stopped.id);
            void refresh();
        }
    }

    async function send(currentStorePublicId, restarting = false) {
        const { draft, effort, clearing, turns } = state.getState();
        const last = turns.at(-1);
        if (restarting && (draft.trim() || !last?.stopped)) return;
        const resumed = restarting ? last : null;
        const question = resumed?.question ?? draft.trim();
        if (!active || !question || flight || clearing) return;
        const previous = !restarting && retry && turns.find(turn => turn.id === retry.id && turn.question === question);
        const original = resumed ?? (previous || null);
        const localOnly = state.getState().localOnly || original?.localOnly === true;
        // 거절이 확인된 요청만 새 실행 ID로 재시도하고 응답을 잃은 요청은 같은 ID로 보호한다.
        const requestId = (previous && retry.requestId) || newClientMessageId()?.replace(/^(........)(....)(....)(....)(............)$/, '$1-$2-$3-$4-$5');
        if (!requestId) { state.setState({ error: '이 브라우저에서는 질문을 보낼 수 없어요.' }); return; }
        // 같은 질문을 이어도 중지한 서버 요청의 ID는 재사용하지 않는다.
        const id = original?.id ?? requestId;
        const interrupted = resumed && stoppedAttempt?.request.turn.id === id ? stoppedAttempt : null;
        const originalScope = original ? original.requestScope ?? {} : null;
        const offer = interrupted?.request.offer ?? (previous ? retry.offer : !restarting && last?.answer?.supportOffer);
        const prefix = resumed?.partialText ?? '';
        const resumeText = prefix.slice(-MAX_RESUME_CHARS).replace(/^[\uDC00-\uDFFF]/u, '');
        const standalone = !contextEnabled() || original?.standalone === true;
        const now = Date.now();
        // 같은 밀리초에 접수한 질문도 표시 순서와 실제 조회 시각을 구분해요.
        const createdAt = original?.createdAt ?? Math.max(now, (last?.createdAt ?? 0) + 1);
        const timestamp = { createdAt, ...(createdAt > now && { askedAt: now }) };
        const memorySize = memorySizes[state.getState().memory];
        const recentSelection = !standalone && !original && recentResult(turns, question, now, memorySize);
        const task = useAuthStore.getState().user?.role === 'ADMIN' && !original && !offer && planAssistantTask(question, standalone ? null : {
            turns, memorySize, current: currentStorePublicId, selected: contextExpiresAt > now && state.getState().searchContext?.storePublicId,
        }, now);
        if (task) {
            const auth = useAuthStore.getState();
            if (!auth.isLoggedIn || auth.user?.id !== memberId || auth.user.role !== 'ADMIN' || auth.isLoggingOut || auth.authRestoring) return;
            retry = null;
            stoppedAttempt = null;
            const entry = { id, question, ...timestamp, standalone, answer: task };
            show(entry, { draft: '', error: '', sentId: id, arrivedId: id });
            await persist(entry, true, false);
            return;
        }
        const scopeForQuestion = () => {
            if (standalone) return {};
            const expiresAt = originalScope ? (originalScope.expiresAt ?? 0) : contextExpiresAt;
            const fresh = expiresAt > Date.now();
            const selected = recentSelection && { ...recentSelection.conditions, storePublicId: recentSelection.storePublicId };
            return {
                currentStorePublicId: normalizeStorePublicId(originalScope ? originalScope.currentStorePublicId : currentStorePublicId),
                searchContext: selected ? normalizeSearchContext(selected) : fresh
                    ? normalizeSearchContext(originalScope ? originalScope.searchContext : state.getState().searchContext) : null,
                expiresAt: selected ? now + SEARCH_CONTEXT_MS : expiresAt,
                revision: originalScope ? (originalScope.revision ?? null) : contextRevision,
                ...(selected && { previous: previousContext([recentSelection.source], localOnly) ?? null }),
                ...(originalScope && Object.hasOwn(originalScope, 'previous') ? {
                    previous: !fresh && originalScope.previous?.availabilityLookup ? undefined : originalScope.previous,
                } : {}),
            };
        };
        const turn = { id, question, ...timestamp, ...(localOnly && { localOnly: true }),
            ...(standalone ? { standalone: true } : {}) };
        const controller = new AbortController();
        const memoryOnly = previous && retry.memoryOnly;
        const request = { requestId, offer, turn: { ...turn, requestScope: scopeForQuestion(),
            ...(resumed ? { stopped: true } : {}), partialText: original?.partialText ?? '' },
            controller, stopPending: interrupted?.notification, awaitingResponse: false, partialText: prefix };
        const ready = state.getState().historyLoading ? restore() : null;
        request.initialSave = Promise.resolve(ready).then(async () => {
            const interruptedStorage = interrupted ? await interrupted.request.initialSave : null;
            const entry = request.stoppedTurn ?? request.turn;
            if (!active || !unsaved.has(id) || (!request.stoppedTurn && flight !== request) || interruptedStorage === 'removed') return 'removed';
            if (state.getState().clearing) return 'memory';
            if (!standalone) {
                const scope = interrupted?.request.turn.requestScope ?? (ready && !originalScope ? scopeForQuestion() : request.turn.requestScope);
                const prior = Object.hasOwn(scope, 'previous') ? scope.previous : previousContext(
                    state.getState().turns.filter(item => chronological(item, turn) < 0).slice(-memorySize), localOnly,
                ) ?? null;
                const requestScope = { ...scope, previous: prior };
                request.turn = { ...request.turn, requestScope };
                if (request.stoppedTurn) request.stoppedTurn = { ...request.stoppedTurn, requestScope };
                if (unsaved.get(id) === entry) show(request.stoppedTurn ?? request.turn);
            }
            return persist(request.stoppedTurn ?? request.turn, !original, memoryOnly || interruptedStorage === 'memory');
        });
        flight = request;
        restoredDraftId = undefined;
        if (!resumed) stoppedAttempt = null;
        show(request.turn, { draft: '', pendingId: id, phase: null, sentId: original ? null : id, arrivedId: null, error: '' });
        const stored = await request.initialSave;
        try {
            if (stored === 'removed') {
                if (flight === request && unsaved.get(id) === request.turn) {
                    unsaved.delete(id);
                    void refresh();
                }
                return;
            }
            request.saved = stored === 'saved';
            if (request.stopPending) await request.stopPending;
            if (controller.signal.aborted || !state.getState().turns.some(item => item.id === id)) return;
            // 다른 탭에서 전송 준비 도중 문맥을 꺼도 이전 문답과 가게가 전달되지 않게 한다.
            const includeContext = !standalone && contextEnabled();
            if (!includeContext && !standalone) {
                request.turn = { ...request.turn, standalone: true, requestScope: {} };
            }
            const { currentStorePublicId: publicId, searchContext, revision: startingRevision, previous: context } = request.turn.requestScope;
            const prior = context ?? (includeContext && localOnly && !recentSelection
                ? localExplanationContext(state.getState().turns, turn) : undefined);
            request.awaitingResponse = true;
            const result = await streamLocalAiTurn(
                { requestId, question, reasoningEffort: effort, shareWithAi: true,
                    ...(localOnly && { localOnly: true }), ...(prior && { previous: prior }),
                    ...(offer ? { supportOfferId: offer.id } : {}),
                    ...(resumeText ? { resumeText } : {}),
                    ...(publicId ? { currentStorePublicId: publicId } : {}), ...(searchContext ? { searchContext } : {}) },
                { signal: controller.signal,
                    onPhase(name) {
                        if (flight === request) state.setState({ phase: name });
                    },
                    onDelta(delta) {
                        if (flight !== request || typeof delta !== 'string' || !delta) return;
                        request.partialText = (request.partialText + delta).slice(0, MAX_PARTIAL_CHARS);
                        if (request.paintTimer !== undefined) return;
                        const paint = () => {
                            if (flight !== request || request.turn.partialText === request.partialText) return;
                            request.turn = { ...request.turn, partialText: request.partialText };
                            show(request.turn);
                        };
                        paint();
                        request.paintTimer = window.setTimeout(() => { request.paintTimer = undefined; paint(); }, 32);
                    } });
            const explanation = result.deviceExplanation && !localOnly && !resumed
                ? await explainOnDevice(question, controller.signal) : null;
            request.awaitingResponse = false;
            if (controller.signal.aborted) return;
            retry = null;
            stoppedAttempt = null;
            const { message, needsCondition, stores, posts, reservations, sources, privateData, controls } = result;
            const bookingDraft = readAiBookingDraft(result.bookingDraft);
            const reservationAction = readAiReservationAction(result.reservationAction);
            const supportOffer = readSupportOffer(result.supportOffer);
            const inlineAvailability = stores?.length === 1 && stores[0].availability
                && result.searchContext?.storePublicId === stores[0].publicId;
            const answerContext = includeContext ? normalizeSearchContext(result.searchContext ?? searchContext) : null;
            const completed = { ...turn, ...(!includeContext && { standalone: true }), answer: { message: (prefix + (explanation ?? message)).slice(0, MAX_PARTIAL_CHARS),
                needsCondition, stores, posts, reservations, sources, searchContext: answerContext,
                ...(inlineAvailability && { inlineAvailability: true }),
                ...(controls && privateData === true && { controls }),
                ...(result.localExplanation && privateData === true && { localExplanation: true }),
                ...((privateData === true || reservationAction) && { privateData: true }), ...(bookingDraft && { bookingDraft }),
                ...(reservationAction && { reservationAction }), ...(supportOffer && { supportOffer }) } };
            flight = null;
            if (includeContext && contextEnabled() && result.searchContext != null) {
                void saveContext(id, result.searchContext, startingRevision, stored === 'memory');
            }
            show(completed, { pendingId: null, phase: null, arrivedId: id });
            await persist(completed, false, stored === 'memory');
        } catch (failure) {
            request.awaitingResponse = false;
            if (controller.signal.aborted) return;
            const status = failure.response?.status ?? failure.status;
            const partialText = request.partialText || previous?.partialText || '';
            const reason = failure.data?.code;
            // 사용량 기록 중 실패하거나 일부라도 답변을 받은 요청은 같은 ID로 보호해요.
            const rejected = !partialText && !failure.isResponseUnconfirmed && rejectedBeforeAnswer.has(reason);
            retry = resumed || status === 422 ? null : {
                id, offer, requestId: rejected ? null : requestId, memoryOnly: stored === 'memory',
            };
            const knownFailure = knownReasons.has(reason) && typeof failure.message === 'string';
            const error = failure.isResponseUnconfirmed ? '연결이 끊겨 답변을 끝까지 받지 못했어요.'
                : failure.isServiceAdmissionRequired ? '서비스 입장을 기다리고 있어요. 입장 후 다시 보내주세요.'
                : failure.isOverloadRateLimited ? '요청이 몰려 답변이 늦어지고 있어요. 잠시 후 다시 보내주세요.'
                : knownFailure ? failure.message : errorCopy[status] || '지금은 AI에 연결할 수 없어요.';
            const failed = { ...request.turn, partialText, error, ...(resumed ? { stopped: true } : {}) };
            if (resumed) stoppedAttempt = { request };
            flight = null;
            if (!resumed && !state.getState().draft) restoredDraftId = id;
            show(failed, { pendingId: null, phase: null, ...(!resumed && { draft: state.getState().draft || question }) });
            await persist(failed, false, stored === 'memory');
        } finally {
            window.clearTimeout(request.paintTimer);
            if (flight === request) {
                flight = null;
                state.setState({ pendingId: null, phase: null });
            }
        }
    }

    return {
        memberId, threadId, state, ask: currentStorePublicId => send(currentStorePublicId),
        restart: currentStorePublicId => send(currentStorePublicId, true), cancel, loadOlder, selectStore,
        open() {
            if (!active) return;
            if (!channel && typeof window.BroadcastChannel === 'function') {
                channel = new window.BroadcastChannel(`reserve-local-ai:${storageId}`);
                channel.onmessage = event => { void refresh(event.data === 'cleared'); };
            }
            state.setState({ sentId: null, arrivedId: null });
            if (state.getState().historyLoading) void restore();
            else void refresh();
        },
        setDraft(draft) {
            if (!active) return;
            restoredDraftId = undefined;
            state.setState({ draft });
        },
        setEffort(effort) {
            if (!active || flight || state.getState().clearing) return;
            // 로컬 선택은 현재 대화에서만 유지하고 다른 대화의 응답 설정을 바꾸지 않아요.
            if (import.meta.env.DEV && effort === 'local') {
                state.setState({ localOnly: true });
                return;
            }
            if (!efforts.includes(effort)) return;
            state.setState({ localOnly: false });
            for (const session of sessions.values()) session.state.setState({ effort });
            try { localStorage.setItem(effortKey, effort); } catch { /* 저장이 차단된 기기에서는 현재 대화에서만 기억한다. */ }
        },
        revokeAppearanceGrant() { state.setState({ appearanceGrant: null }); },
        resolveControls(turnId, controls, text, apply, option) {
            const { turns, pendingId, clearing } = state.getState();
            const turn = turns.at(-1);
            const auth = useAuthStore.getState();
            if (!active || pendingId || clearing || !auth.isLoggedIn || auth.authRestoring || auth.isLoggingOut
                || auth.user?.id !== memberId || auth.user?.role !== 'ADMIN'
                || turn?.id !== turnId || !turn.answer?.privateData || turn.answer.controls !== controls) return;
            if (apply && (controls.kind !== 'change' || !(controls.expiresAt > Date.now()))) return;
            const { appearanceGrant, arrivedId } = state.getState();
            const eligible = contextEnabled() && ['theme', 'surface', 'season', 'bubble', 'background', 'font'].includes(controls.setting);
            if (option === 'use' && (!eligible || appearanceGrant?.setting !== controls.setting || arrivedId !== turnId
                || appearanceGrant.turnId === turnId || appearanceGrant.expiresAt <= Date.now())) return;
            apply?.();
            const grant = eligible && apply && option === 'allow-next'
                ? { setting: controls.setting, expiresAt: Date.now() + 600000, turnId } : null;
            state.setState({ appearanceGrant: grant,
                turns: [...turns.slice(0, -1), { ...turn, answer: { message: text, privateData: true } }] });
        },
        reviewWatchedSlot(turnId, task, time) {
            const { turns, clearing, pendingId } = state.getState();
            const last = turns.at(-1);
            const auth = useAuthStore.getState();
            if (!active || clearing || pendingId || !contextEnabled() || !auth.isLoggedIn || auth.user?.id !== memberId
                || auth.user.role !== 'ADMIN' || auth.isLoggingOut || auth.authRestoring || last?.id !== turnId
                || last.answer?.task !== task || !currentTask(task) || task.kind !== 'watch') return;
            const { date, guests, from, until } = task.watch;
            if (time < from || time >= until) return;
            const draft = readAiBookingDraft({ storePublicId: task.storePublicId, date, guests, time, expiresAt: task.expiresAt });
            if (!draft) return;
            const answer = { privateData: true, message: '예약금 0원 조건으로 신청 내용을 확인해 주세요.',
                bookingDraft: { ...draft, zeroDepositOnly: true } };
            state.setState({ turns: [...turns.slice(0, -1), { ...last, answer }] });
        },
        completeReservationAction(turnId, text) {
            if (!active) return;
            state.setState(({ turns }) => ({ turns: turns.map(turn => turn.id === turnId && turn.answer
                ? { ...turn, answer: { ...turn.answer, bookingDraft: undefined, reservationAction: undefined, reservationOutcome: text } } : turn) }));
        },
        recordReservationReply(turnId, question) {
            if (!active) return;
            state.setState(({ turns, draft }) => ({
                turns: turns.map(turn => turn.id === turnId && turn.answer
                    ? { ...turn, answer: { ...turn.answer, reservationReplies: [...(turn.answer.reservationReplies ?? []).slice(-9), question] } }
                    : turn),
                draft: draft.trim() === question ? '' : draft,
            }));
        },
        setSpeed(speed) {
            if (!active || !speeds.includes(speed)) return;
            try { localStorage.setItem(speedKey, speed); } catch { /* 현재 세션에서만 유지해요. */ }
            for (const session of sessions.values()) session.state.setState({ speed });
        },
        setMemory(memory) {
            if (!active || !Object.hasOwn(memorySizes, memory)) return;
            try { localStorage.setItem(rangeKey, memory); } catch { /* 현재 세션에서만 유지해요. */ }
            for (const session of sessions.values()) session.state.setState({ memory });
        },
        setContextEnabled(enabled) {
            if (!active || typeof enabled !== 'boolean') return;
            try {
                localStorage.setItem(contextKey, String(enabled));
                sessionContextPreference = undefined;
            } catch { sessionContextPreference = enabled; }
            for (const session of sessions.values()) session.syncContext(sessionContextPreference, enabled);
        },
        syncContext(preference, enabled) {
            sessionContextPreference = preference;
            state.setState({ contextEnabled: enabled, appearanceGrant: null });
        },
        async clear({ leave = false, createdAt } = {}) {
            if (active && !leave && state.getState().historyLoading) await restore();
            const { clearing, turns } = state.getState();
            if (!active || clearing || (!leave && !turns.length)) return false;
            const emptyAt = leave ? undefined : (turns.at(-1)?.createdAt ?? createdAt ?? Date.now());
            void cancel();
            state.setState({ clearing: true, pendingId: null });
            try {
                if (typeof indexedDB !== 'undefined') await deleteAiHistory(storageId, emptyAt);
                if (!active) return false;
                ++readVersion;
                editsDuringRead = null;
                ++pageGeneration;
                unsaved.clear();
                deletedElsewhere = null;
                extended = false;
                olderCursor = null;
                newestSaved = null;
                contextRevision = null;
                contextExpiresAt = 0;
                localContext = false;
                stoppedAttempt = null;
                retry = null;
                state.setState(({ draft, effort, speed, memory, localOnly }) => ({
                    ...empty, draft: leave || restoredDraftId ? '' : draft, effort, speed, memory, localOnly, historyLoading: false,
                    contextEnabled: contextEnabled(), emptyAt: typeof indexedDB === 'undefined' ? emptyAt : null,
                }));
                restoredDraftId = undefined;
                finishFirstRead?.();
                channel?.postMessage('cleared');
                notifyThreadList(memberId);
                return true;
            } finally {
                if (active) state.setState({ clearing: false });
            }
        },
        dispose() {
            active = false;
            window.removeEventListener('storage', syncContextPreference);
            editsDuringRead = null;
            stopRequest();
            stoppedAttempt = null;
            channel?.close();
            unsaved.clear();
            state.setState(empty);
            finishFirstRead?.();
        },
    };
}

// 화면을 닫아도 이미 보낸 질문은 끝까지 받되 계정·로그인 세션을 넘겨 이어받지 않는다.
useAuthStore.subscribe((next, before) => {
    if (next.sessionRevision !== before.sessionRevision || next.user?.id !== before.user?.id
        || next.user?.role !== before.user?.role || next.isLoggingOut) {
        endSession();
    }
});

function endSession() {
    for (const session of sessions.values()) session.dispose();
    sessions.clear();
    current = undefined;
}

const listChannelName = memberId => `reserve-local-ai-list:${memberId}`;

function notifyThreadList(memberId) {
    if (typeof window.BroadcastChannel !== 'function') return;
    const channel = new window.BroadcastChannel(listChannelName(memberId));
    channel.postMessage('cleared');
    channel.close();
}

export function listenForAiClears(memberId, refresh) {
    if (typeof window.BroadcastChannel !== 'function') return undefined;
    const channel = new window.BroadcastChannel(listChannelName(memberId));
    channel.onmessage = event => { if (event.data === 'cleared') refresh(); };
    return () => channel.close();
}

export function activeAiThreads(memberId, includeSaved = true) {
    const rows = [];
    for (const session of sessions.values()) {
        if (session.memberId !== memberId) continue;
        const { turns, emptyAt, pendingId, storageWarning } = session.state.getState();
        if (!includeSaved && !storageWarning && !pendingId && emptyAt == null) continue;
        const last = turns.at(-1);
        if (last) {
            const { question, createdAt } = persistableAiTurn(last);
            rows.push({ threadId: session.threadId, question, createdAt });
        } else if (emptyAt != null) rows.push({ threadId: session.threadId, createdAt: emptyAt });
    }
    return rows;
}

export async function clearAiThread(memberId, { threadId, question, createdAt }, leave) {
    if (!leave && question == null) return false;
    const operation = JSON.stringify([memberId, threadId]);
    if (pendingThreadRemovals.has(operation)) return false;
    const session = sessions.get(threadId);
    if (session?.memberId === memberId) return session.clear({ leave, createdAt });
    const key = threadKey(memberId, threadId);
    // 목록에서만 연 방은 clearing 상태를 보관할 대화 세션이 없어요.
    pendingThreadRemovals.add(operation);
    try { await deleteAiHistory(key, leave ? undefined : createdAt); }
    finally { pendingThreadRemovals.delete(operation); }
    if (typeof window.BroadcastChannel === 'function') {
        const channel = new window.BroadcastChannel(`reserve-local-ai:${key}`);
        channel.postMessage('cleared');
        channel.close();
    }
    notifyThreadList(memberId);
    return true;
}

export function getLocalAiConversation(memberId, threadId) {
    if (current?.memberId !== memberId) endSession();
    const key = threadId ?? current?.threadId ?? 'legacy';
    for (const [id, session] of sessions) {
        const { pendingId, clearing, draft, storageWarning, emptyAt } = session.state.getState();
        if (id === key || pendingId || clearing || draft || storageWarning || emptyAt != null) continue;
        session.dispose();
        sessions.delete(id);
    }
    if (!sessions.has(key)) sessions.set(key, createConversation(memberId, key));
    current = sessions.get(key);
    return current;
}
