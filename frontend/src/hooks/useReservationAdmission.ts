import { useCallback, useEffect, useLayoutEffect, useState, type Dispatch, type SetStateAction } from 'react';
import useAuthStore from '../store/useAuthStore';
import admissionService, { type AdmissionScope } from '../services/admissionService';
import { newReservationRequestId } from '../utils/reservationRequest';
import { admissionPollingTiming, createAdmissionPollingCoordinator, readAdmissionStatus } from '../utils/admissionPollingCoordinator';
import { createAdmissionLifecycle, type ReservationStep } from '../utils/admissionMachine';
import type { AdmissionIdentity, AdmissionOwner, AdmissionPoller, SharedStatus } from '../utils/admissionPollingCoordinator';

type Campaign = { id: string; opensAt: string; closesAt: string; leaseSeconds: number };
type Attempt = { campaignId: string; ticket: string | null; requestId: string; expiresAt: number };
type Metadata = { owner: AdmissionOwner; attempts: Record<string, Attempt> };
type Decision = false | null | { ticket: string; requestId: string; expiresAt: number };
type ReservationStatus = SharedStatus & {
    state: Exclude<SharedStatus['state'], 'NOT_JOINED' | 'BYPASS'>;
    ticket: string | null;
};
type AdmissionError = { name?: string; message?: string; status?: number; response?: { status?: number };
    admissionStorageError?: boolean; admissionProtocolError?: boolean };
type View = {
    open: boolean; busy: boolean; campaign: Campaign | null; status: ReservationStatus | null; attempt: Attempt | null;
    error: AdmissionError | null; errorStep: ReservationStep | null; serverOffset: number; now: number;
};
type Run = {
    identity: string; owner: AdmissionOwner; scope: AdmissionScope; scopeKey: string;
    resolve: (decision: Decision) => void; promise: Promise<Decision>; lifecycle: ReturnType<typeof createAdmissionLifecycle>;
    timer: ReturnType<typeof setTimeout> | null; controller: AbortController | null; poller?: AdmissionPoller | null;
    attempt: Attempt | null; status: ReservationStatus | null; campaign: Campaign | null;
    serverOffset: number; presented: boolean; failedStep?: ReservationStep | null;
    next?: { step: ReservationStep; at: number } | null; resume?: boolean;
};

const STORAGE_KEY = 'reserve-admission-attempts-v1';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const isUuid = (value: unknown): value is string => typeof value === 'string' && UUID.test(value);
const CAMPAIGN_ID = /^[a-z0-9][a-z0-9-]{0,47}$/;
const STATES = new Set(['WAITING', 'ADMITTED', 'CLAIMED', 'CONSUMED', 'EXPIRED', 'CANCELLED', 'NOT_OPEN', 'CLOSED', 'FULL']);
const LIVE_STATES = new Set(['WAITING', 'ADMITTED', 'CLAIMED']);
const EMPTY_VIEW: View = { open: false, busy: false, campaign: null, status: null, attempt: null,
    error: null, errorStep: null, serverOffset: 0, now: 0 };
const sessionIdentity = (state: AdmissionIdentity) => `${state.user?.id ?? 'anonymous'}:${state.user?.role ?? ''}:${state.sessionRevision}`;
const ownerOf = (state: AdmissionIdentity) => state.user?.id != null ? { userId: String(state.user.id), role: state.user.role } : null;
const abortError = () => new DOMException('예약 입장 확인을 중단했어요.', 'AbortError');
const storageError = () => Object.assign(new Error('이전 입장 정보를 확인하지 못했어요. 예약 내역을 먼저 확인한 뒤 다시 시도해주세요.'), { admissionStorageError: true });
const protocolError = (message: string) => Object.assign(new Error(message), { admissionProtocolError: true });

function readMetadata(owner: AdmissionOwner): Metadata {
    try {
        const raw = sessionStorage.getItem(STORAGE_KEY);
        if (!raw) return { owner, attempts: {} };
        const value = JSON.parse(raw) as Metadata & { version: number };
        if (value?.version !== 1 || !value.owner || !value.attempts
            || typeof value.attempts !== 'object' || Array.isArray(value.attempts)) throw storageError();
        if (value.owner.userId !== owner.userId || value.owner.role !== owner.role) {
            sessionStorage.removeItem(STORAGE_KEY);
            return { owner, attempts: {} };
        }
        const attempts: Record<string, Attempt> = {};
        for (const [id, record] of Object.entries(value.attempts)) {
            if (!CAMPAIGN_ID.test(id) || record?.campaignId !== id || !isUuid(record.requestId)
                || record.ticket !== null && !isUuid(record.ticket)
                || !Number.isSafeInteger(record.expiresAt) || record.expiresAt < 0) throw storageError();
            attempts[id] = { campaignId: id, ticket: record.ticket, requestId: record.requestId, expiresAt: record.expiresAt };
        }
        return { owner, attempts };
    } catch { throw storageError(); }
}

function saveMetadata(owner: AdmissionOwner, attempt: Attempt) {
    const metadata = readMetadata(owner);
    metadata.attempts[attempt.campaignId] = attempt;
    try { sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, ...metadata })); }
    catch { throw storageError(); }
}

function forgetMetadata(owner: AdmissionOwner, attempt: Attempt) {
    const metadata = readMetadata(owner);
    const saved = metadata.attempts[attempt?.campaignId];
    if (!saved || saved.requestId !== attempt.requestId || saved.ticket !== attempt.ticket) return;
    delete metadata.attempts[attempt.campaignId];
    try {
        if (Object.keys(metadata.attempts).length) sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, ...metadata }));
        else sessionStorage.removeItem(STORAGE_KEY);
    } catch { throw storageError(); }
}

function scopeKey(scope: AdmissionScope) {
    if (!Number.isSafeInteger(Number(scope?.storeId)) || Number(scope.storeId) < 1
        || !/^\d{4}-\d{2}-\d{2}$/.test(scope.date) || !/^\d{2}:\d{2}(:\d{2})?$/.test(scope.time)) {
        throw new Error('예약 날짜와 시간을 다시 확인해주세요.');
    }
    return `${scope.storeId}:${scope.date}:${scope.time.length === 5 ? `${scope.time}:00` : scope.time}`;
}

function campaignOf(input: unknown) {
    const value = input as Campaign | null;
    if (value === null) return null;
    if (!value || typeof value.id !== 'string' || !CAMPAIGN_ID.test(value.id)
        || typeof value.opensAt !== 'string' || typeof value.closesAt !== 'string'
        || !Number.isFinite(Date.parse(value.opensAt)) || !Number.isFinite(Date.parse(value.closesAt))
        || Date.parse(value.closesAt) <= Date.parse(value.opensAt)
        || !Number.isFinite(value.leaseSeconds) || value.leaseSeconds <= 0) throw protocolError('입장 대기 설정을 확인하지 못했어요.');
    return { id: value.id, opensAt: value.opensAt, closesAt: value.closesAt, leaseSeconds: value.leaseSeconds };
}

function statusOf(input: unknown, campaign: Campaign): ReservationStatus {
    const value = input as ReservationStatus | null;
    const ticket = value?.ticket || null;
    if (!value || value.campaignId !== campaign.id || !STATES.has(value.state)
        || ticket !== null && !isUuid(ticket)
        || !Number.isSafeInteger(value.position) || value.position < 0
        || !Number.isSafeInteger(value.expiresAt) || value.expiresAt < 0
        || !Number.isSafeInteger(value.serverTime) || value.serverTime < 0
        || ['WAITING', 'ADMITTED', 'CLAIMED', 'CONSUMED'].includes(value.state) && !ticket
        || value.state === 'ADMITTED' && value.expiresAt <= 0
        || value.state === 'WAITING' && value.position < 1) throw protocolError('입장 상태를 확인하지 못했어요.');
    const heartbeat = Number(value.heartbeatTimeoutSeconds);
    const timing = admissionPollingTiming({ ...value,
        heartbeatTimeoutSeconds: Number.isFinite(heartbeat) && heartbeat >= 30 && heartbeat <= 300 ? heartbeat : 90 });
    return { ...value, ticket, heartbeatTimeoutSeconds: timing.heartbeatTimeoutSeconds, pollAfterSeconds: timing.pollAfterSeconds };
}

// 새로고침 시 실행 버전이 초기화되므로 첫 본인 인증 복구만 저장된 소유자 정보를 재사용한다.
let initialOwnerRestore = !ownerOf(useAuthStore.getState()) && !useAuthStore.getState().isLoggingOut;
const unsubscribe = useAuthStore.subscribe((state, previous) => {
    if (sessionIdentity(state) !== sessionIdentity(previous)) {
        const owner = ownerOf(state);
        const restoring = initialOwnerRestore && !ownerOf(previous) && owner
            && previous.authRestoring === true && state.authRestoring === true;
        initialOwnerRestore = false;
        if (restoring) {
            // 다른 소유자의 메타데이터는 지우고 읽을 수 없는 복구 데이터로 새 요청을 허용하지 않는다.
            try { readMetadata(owner); } catch { /* 호출부는 새 요청 전에 결과 복구를 확인한다. */ }
        } else {
            try { sessionStorage.removeItem(STORAGE_KEY); } catch { /* 저장소를 읽을 수 없으면 복구 조회도 차단한다. */ }
        }
    } else if (previous.authRestoring && !state.authRestoring) initialOwnerRestore = false;
});
const hot = import.meta.hot;
hot?.dispose(unsubscribe);

/* 진행 판단은 하나만 유지하고 늦은 응답도 현재 세션·실행 경계를 통과시킨다. */
function createAdmissionFlow(onChange: Dispatch<SetStateAction<View>>) {
    let mounted = false;
    let identity = sessionIdentity(useAuthStore.getState());
    let active: Run | null = null;
    let lookupCache: { key: string; identity: string; campaign: Campaign | null; until: number } | null = null;
    const lookups = new Set<AbortController>();
    const current = (run: Run) => mounted && active === run && run.identity === sessionIdentity(useAuthStore.getState());
    const emit = (run: Run, patch: Partial<View>) => {
        if (run.presented && current(run)) onChange(previous => current(run) ? { ...previous, ...patch } : previous);
    };
    const present = (run: Run, patch: Partial<View>) => {
        if (!current(run)) return;
        if (run.presented) { emit(run, patch); return; }
        run.presented = true;
        onChange(previous => current(run)
            ? { ...EMPTY_VIEW, open: true, busy: run.lifecycle.busy, now: Date.now(), ...patch } : previous);
    };
    const clearTimer = (run: Run) => { if (run.timer !== null) clearTimeout(run.timer); run.timer = null; };
    const assertIdentity = (expected: string) => {
        const owner = ownerOf(useAuthStore.getState());
        if (!mounted || !owner || identity !== expected
            || expected !== sessionIdentity(useAuthStore.getState())) throw abortError();
        return owner;
    };
    const finish = (run: Run, result: Decision) => {
        if (active !== run) return;
        active = null;
        run.lifecycle.stop();
        clearTimer(run);
        run.controller?.abort();
        run.poller?.dispose();
        if (run.presented) onChange(previous => ({ ...previous, open: false, busy: false }));
        run.resolve(result);
    };

    async function lookup(scope: AdmissionScope, expected: string, signal: AbortSignal, force = false) {
        const key = scopeKey(scope);
        if (!force && lookupCache?.identity === expected && lookupCache.key === key && lookupCache.until > Date.now()) return lookupCache.campaign;
        const campaign = campaignOf(await admissionService.find(scope, signal));
        assertIdentity(expected);
        if (signal.aborted) throw abortError();
        lookupCache = { key, identity: expected, campaign, until: Date.now() + 3000 };
        return campaign;
    }

    function schedule(run: Run, step: ReservationStep, delay: number) {
        clearTimer(run);
        run.next = { step, at: Date.now() + Math.max(0, delay) };
        if (document.visibilityState === 'hidden' || !current(run)) return;
        run.timer = setTimeout(() => {
            run.timer = null;
            if (run.next && run.next.at > Date.now()) schedule(run, step, run.next.at - Date.now());
            else void request(run, step, step === 'status');
        }, Math.min(Math.max(0, delay), 2147483647));
    }

    function applyStatus(run: Run, value: unknown, step: ReservationStep, observedAt = Date.now(), source = 'server') {
        if (!run.campaign) throw protocolError('입장 대기 설정을 확인하지 못했어요.');
        const status = statusOf(value, run.campaign);
        if (status.ticket) {
            if (run.attempt?.ticket && run.attempt.ticket !== status.ticket) throw protocolError('입장권이 변경됐어요. 기존 예약 요청을 먼저 확인해주세요.');
            run.attempt = { campaignId: run.campaign.id, ticket: status.ticket,
                requestId: run.attempt?.requestId || newReservationRequestId(), expiresAt: status.expiresAt || run.attempt?.expiresAt || 0 };
            saveMetadata(run.owner, run.attempt);
        }
        run.status = status;
        run.serverOffset = status.serverTime > 0 ? status.serverTime - observedAt : run.serverOffset;
        run.failedStep = null;
        emit(run, { campaign: run.campaign, status, attempt: run.attempt, error: null, errorStep: null,
            serverOffset: run.serverOffset, now: Date.now() });
        if (step === 'cancel' && ['CANCELLED', 'EXPIRED'].includes(status.state)) {
            if (run.attempt) forgetMetadata(run.owner, run.attempt);
            finish(run, false);
            return;
        }
        if (LIVE_STATES.has(status.state)) {
            if (!run.poller && source === 'server' && run.attempt?.ticket) {
                run.poller = createAdmissionPollingCoordinator({ owner: run.owner, campaignId: run.campaign.id,
                    ticket: run.attempt.ticket, verifiedStatus: status, isCurrent: () => current(run),
                    isVisible: () => document.visibilityState !== 'hidden' });
            }
            const timing = admissionPollingTiming(status);
            const delay = Math.min(timing.heartbeatTimeoutSeconds * 1000 / 3, timing.intervalMs + Math.random() * 500);
            // 공유 응답의 최초 관찰 시각을 유지해 수신만으로 유효 시간·하트비트를 늘리지 않는다.
            schedule(run, 'status', Math.max(0, observedAt + delay - Date.now()));
        }
        else if (status.state === 'NOT_OPEN') {
            const untilOpen = Date.parse(run.campaign.opensAt) - (Date.now() + run.serverOffset);
            // 서버 시각이 없으면 로컬 시계 오차로 POST를 반복하지 않는다.
            schedule(run, 'join', untilOpen > 0 ? untilOpen : 15000);
        }
        else {
            run.next = null; // 정원 초과·종료 상태는 사용자 재시도 전까지 새 입장권을 자동 발급하지 않는다.
            run.poller?.dispose(); run.poller = null;
        }
        run.lifecycle.accept(status.state, status.expiresAt - run.serverOffset);
    }

    async function request(run: Run, step: ReservationStep, periodic = false) {
        if (!current(run) || document.visibilityState === 'hidden' && step === 'status' || !run.lifecycle.start(step)) return;
        clearTimer(run);
        run.next = null;
        run.controller = new AbortController();
        emit(run, { busy: true, error: null, errorStep: null });
        try {
            if (step === 'lookup') {
                run.campaign = await lookup(run.scope, run.identity, run.controller.signal, Boolean(run.failedStep));
                if (!current(run)) return;
                if (!run.campaign) { finish(run, null); return; }
                run.attempt = readMetadata(run.owner).attempts[run.campaign.id] || null;
                present(run, { campaign: run.campaign, attempt: run.attempt });
                if (run.attempt?.ticket) schedule(run, 'status', 0);
                else {
                    const untilOpen = Date.parse(run.campaign.opensAt) - Date.now();
                    if (untilOpen > 0) {
                        run.status = { campaignId: run.campaign.id, state: 'NOT_OPEN', ticket: null,
                            position: 0, expiresAt: 0, serverTime: 0, pollAfterSeconds: 4, heartbeatTimeoutSeconds: 90 };
                        emit(run, { status: run.status });
                        schedule(run, 'join', untilOpen);
                    } else schedule(run, 'join', 0);
                }
                run.lifecycle.accept(run.status?.state ?? null);
            } else {
                const campaign = run.campaign;
                if (!campaign) throw protocolError('입장 대기 설정을 확인하지 못했어요.');
                if (step === 'join' && !run.attempt) {
                    run.attempt = { campaignId: campaign.id, ticket: null, requestId: newReservationRequestId(), expiresAt: 0 };
                    saveMetadata(run.owner, run.attempt);
                }
                if (step === 'join') {
                    const result = await admissionService.join(campaign.id, run.controller.signal);
                    if (current(run)) applyStatus(run, result, step);
                    return;
                }
                const ticket = run.attempt?.ticket;
                if (!ticket) throw protocolError('입장 상태를 확인하지 못했어요.');
                if (step === 'status') {
                    const fetchStatus = async (signal: AbortSignal) => {
                        const status = statusOf(await admissionService.status(campaign.id, ticket, signal), campaign);
                        if (status.ticket && status.ticket !== ticket) throw protocolError('입장권이 변경됐어요. 기존 예약 요청을 먼저 확인해주세요.');
                        return status;
                    };
                    const options = { signal: run.controller.signal, ...admissionPollingTiming(run.status || {}) };
                    // 초기 복구와 명시적 재시도는 현재 탭의 입장권을 서버에서 확인한다.
                    const result = periodic && run.poller ? await run.poller.read(fetchStatus, options)
                        : await readAdmissionStatus(fetchStatus, options);
                    const status = result.source === 'remote' ? { ...result.status, ticket } : result.status;
                    if (current(run)) applyStatus(run, status, step, result.observedAt, result.source);
                } else {
                    const result = await admissionService.cancel(campaign.id, ticket, run.controller.signal);
                    if (current(run)) applyStatus(run, result, step);
                }
            }
        } catch (cause) {
            const error = cause as AdmissionError;
            if (!current(run) || run.controller.signal.aborted || error?.name === 'AbortError') return;
            run.failedStep = step;
            run.lifecycle.fail();
            present(run, { error, errorStep: step });
            const status = error?.status ?? error?.response?.status;
            const transient = !error?.admissionStorageError && !error?.admissionProtocolError
                && (status == null || status === 408 || status === 429 || status >= 500);
            if (transient && (step === 'status' || step === 'join')) {
                const minimum = step === 'join' ? 15000 : 4000;
                const timing = admissionPollingTiming(run.status || {});
                const cap = step === 'join' ? 30000 : timing.retryCapMs;
                schedule(run, step, Math.min(cap, minimum * 2 ** Math.min(run.lifecycle.failures - 1, 3) + Math.random() * 500));
            }
        } finally {
            run.lifecycle.interrupt();
            emit(run, { busy: false });
            if (current(run) && run.resume && document.visibilityState !== 'hidden') { run.resume = false; resume(run); }
        }
    }

    function resume(run: Run) {
        if (!current(run)) return;
        if (run.lifecycle.busy) { run.resume = true; return; }
        if (LIVE_STATES.has(run.status?.state ?? '') && run.attempt?.ticket) void request(run, 'status', true);
        else if (run.next) schedule(run, run.next.step, run.next.at - Date.now());
    }
    const visibilityChanged = () => {
        if (!active) return;
        if (document.visibilityState === 'hidden') {
            clearTimer(active);
            if (active.lifecycle.step === 'status') active.controller?.abort();
        } else resume(active);
    };

    return {
        mount: () => { mounted = true; document.addEventListener('visibilitychange', visibilityChanged); },
        dispose: () => {
            mounted = false;
            document.removeEventListener('visibilitychange', visibilityChanged);
            if (active) finish(active, false);
            lookups.forEach(controller => controller.abort()); lookups.clear();
        },
        syncIdentity: (next: string) => {
            if (identity === next) return;
            if (active) finish(active, false);
            lookups.forEach(controller => controller.abort()); lookups.clear();
            lookupCache = null;
            identity = next;
        },
        getPendingAttempt: async (scope: AdmissionScope, expected: string, { storedTicketOnly = false } = {}) => {
            const owner = assertIdentity(expected);
            if (storedTicketOnly && !Object.values(readMetadata(owner).attempts).some(attempt => attempt.ticket)) return null;
            const controller = new AbortController();
            lookups.add(controller);
            try {
                const campaign = await lookup(scope, expected, controller.signal);
                assertIdentity(expected);
                if (!campaign) return null;
                const attempt = readMetadata(owner).attempts[campaign.id];
                return attempt?.ticket ? { ...attempt } : null;
            } finally { lookups.delete(controller); }
        },
        restoreEntry: async (scope: AdmissionScope, expected: string, signal?: AbortSignal) => {
            const owner = assertIdentity(expected);
            if (!Object.values(readMetadata(owner).attempts).some(attempt => attempt.ticket)) return null;
            const controller = new AbortController();
            lookups.add(controller);
            const combined = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
            try {
                const campaign = await lookup(scope, expected, combined);
                assertIdentity(expected);
                if (!campaign || combined.aborted) return null;
                const attempt = readMetadata(owner).attempts[campaign.id];
                const ticket = attempt?.ticket;
                if (!ticket) return null;
                const requestedAt = Date.now();
                const result = await readAdmissionStatus(async requestSignal =>
                    statusOf(await admissionService.status(campaign.id, ticket, requestSignal), campaign), { signal: combined });
                assertIdentity(expected);
                if (combined.aborted) throw abortError();
                const status = result.status;
                if (status.ticket && status.ticket !== attempt.ticket) throw protocolError('입장권이 변경됐어요. 기존 예약 요청을 먼저 확인해주세요.');
                // 완료·만료 입장권은 결과 복구에만 사용하고 유효 입장 권한으로 표시하지 않는다.
                if (status.state !== 'ADMITTED' || status.expiresAt <= status.serverTime) return null;
                const expiresAt = status.expiresAt - status.serverTime + Math.min(requestedAt, result.observedAt);
                if (expiresAt <= Date.now()) return null;
                return { ticket: attempt.ticket, requestId: attempt.requestId,
                    expiresAt };
            } finally { lookups.delete(controller); }
        },
        enter: (scope: AdmissionScope, expected: string) => {
            let owner: AdmissionOwner;
            try { owner = assertIdentity(expected); scopeKey(scope); } catch (error) { return Promise.reject(error); }
            if (active?.scopeKey === scopeKey(scope)) return active.promise;
            if (active) finish(active, false);
            let resolve!: (value: Decision) => void;
            const promise = new Promise<Decision>(done => { resolve = done; });
            const run: Run = { identity: expected, owner, scope, scopeKey: scopeKey(scope),
                resolve, promise, timer: null, controller: null, lifecycle: createAdmissionLifecycle(), attempt: null, status: null,
                campaign: null, serverOffset: 0, presented: false };
            active = run;
            // 대기 대상이 확인되기 전에는 제출 버튼의 진행 상태만 유지한다.
            void request(run, 'lookup');
            return promise;
        },
        dismiss: (expected: string) => { if (active?.identity === expected) finish(active, false); },
        cancel: (expected: string) => {
            const run = active;
            if (!run || run.identity !== expected || run.lifecycle.busy) return;
            if (!run.attempt?.ticket) { finish(run, false); return; }
            if (['CLAIMED', 'CONSUMED'].includes(run.status?.state ?? '')) return;
            void request(run, 'cancel');
        },
        retry: (expected: string) => {
            const run = active;
            if (!run || run.identity !== expected || !current(run) || run.lifecycle.busy) return;
            let step = run.failedStep || (run.attempt?.ticket ? 'status' : 'join');
            if (['EXPIRED', 'CANCELLED', 'CONSUMED'].includes(run.status?.state ?? '') && !run.failedStep) {
                try { if (run.attempt) forgetMetadata(run.owner, run.attempt); }
                catch (error) { emit(run, { error: error as AdmissionError, errorStep: 'status' }); return; }
                run.attempt = null;
                run.status = null;
                run.poller?.dispose(); run.poller = null;
                step = 'join';
                emit(run, { attempt: null, status: null });
            }
            if (run.campaign && run.status?.state === 'NOT_OPEN' && !run.failedStep) {
                schedule(run, 'join', Date.parse(run.campaign.opensAt) - (Date.now() + run.serverOffset));
            } else void request(run, step);
        },
        continueReservation: (expected: string) => {
            const run = active;
            if (!run || run.identity !== expected || !current(run) || !run.attempt?.ticket
                || !run.status || !run.lifecycle.confirm(Date.now())) return;
            finish(run, { ticket: run.attempt.ticket, requestId: run.attempt.requestId,
                expiresAt: run.status.expiresAt - run.serverOffset });
        },
        complete: (attempt: { requestId: string; ticket?: string | null }, expected: string) => {
            try {
                const owner = assertIdentity(expected);
                if (!isUuid(attempt?.requestId)) return;
                const saved = Object.values(readMetadata(owner).attempts).find(record => record.requestId === attempt.requestId
                    && (!attempt.ticket || record.ticket === attempt.ticket));
                if (saved) forgetMetadata(owner, saved);
            } catch { /* 확정 예약이 정본이며 남은 메타데이터는 같은 요청의 복구에만 사용한다. */ }
        },
    };
}

/* 예약 복구 전에 getPendingAttempt를 확인하며 enter는 예약을 제출하지 않는다. */
export default function useReservationAdmission() {
    const identity = useAuthStore(sessionIdentity);
    const [view, setView] = useState(EMPTY_VIEW);
    const [flow] = useState(() => createAdmissionFlow(setView));
    useEffect(() => { flow.mount(); return () => flow.dispose(); }, [flow]);
    useLayoutEffect(() => { flow.syncIdentity(identity); }, [flow, identity]);
    useEffect(() => {
        if (!view.open || view.status?.state !== 'ADMITTED') return undefined;
        const timer = setInterval(() => setView(previous => ({ ...previous, now: Date.now() })), 1000);
        return () => clearInterval(timer);
    }, [view.open, view.status?.state]);
    const enter = useCallback((scope: AdmissionScope) => flow.enter(scope, identity), [flow, identity]);
    const getPendingAttempt = useCallback((scope: AdmissionScope, options?: { storedTicketOnly?: boolean }) => flow.getPendingAttempt(scope, identity, options), [flow, identity]);
    const restoreEntry = useCallback((scope: AdmissionScope, signal?: AbortSignal) => flow.restoreEntry(scope, identity, signal), [flow, identity]);
    const complete = useCallback((attempt: { requestId: string; ticket?: string | null }) => flow.complete(attempt, identity), [flow, identity]);
    const cancel = useCallback(() => flow.cancel(identity), [flow, identity]);
    const onClose = useCallback(() => flow.dismiss(identity), [flow, identity]);
    const onRetry = useCallback(() => flow.retry(identity), [flow, identity]);
    const onContinue = useCallback(() => flow.continueReservation(identity), [flow, identity]);
    const remainingSeconds = view.status && view.status.expiresAt > 0 ? Math.max(0, Math.ceil((view.status.expiresAt - view.now - view.serverOffset) / 1000)) : null;
    return { enter, getPendingAttempt, restoreEntry, complete, cancel,
        modalProps: { open: view.open, busy: view.busy, campaign: view.campaign, status: view.status,
            error: view.error, errorStep: view.errorStep, hasTicket: Boolean(view.attempt?.ticket), remainingSeconds,
            canContinue: view.status?.state === 'ADMITTED' && (remainingSeconds ?? 0) > 0 && !view.busy && !view.error,
            onClose, onCancel: cancel, onRetry, onContinue } };
}

export type AdmissionModalProps = ReturnType<typeof useReservationAdmission>['modalProps'];
