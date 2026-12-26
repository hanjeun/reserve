import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import service from '../services/serviceAdmissionService';
import useAuthStore from '../store/useAuthStore';
import { currentSession, isCurrentSession } from '../api/sessionScope';
import { subscribeServiceAdmission, completeServiceAdmission, cancelServiceAdmission } from '../api/serviceAdmissionGate';
import { admissionPollingTiming, createAdmissionPollingCoordinator, readAdmissionStatus } from '../utils/admissionPollingCoordinator';
import { createAdmissionLifecycle, type ServiceStep } from '../utils/admissionMachine';
import type { AdmissionIdentity, AdmissionPoller } from '../utils/admissionPollingCoordinator';
import { serviceEntryStatus, type ServiceEntryStatus } from '../utils/serviceAdmissionStatus';
export { serviceEntryStatus } from '../utils/serviceAdmissionStatus';

type ServiceView = { open: boolean; busy: boolean; status: ServiceEntryStatus | null; error: unknown };
const initial: ServiceView = { open: false, busy: false, status: null, error: null };
const live = (status: ServiceEntryStatus | null) => status?.state === 'WAITING' || status?.state === 'ADMITTED';
const visible = () => globalThis.document?.visibilityState !== 'hidden';
const abortError = () => new DOMException('입장 확인을 중단했어요.', 'AbortError');
const identityOf = (state: AdmissionIdentity) => `${state.user?.id ?? 'anonymous'}:${state.user?.role ?? ''}:${state.sessionRevision}`;
const shouldPoll = (status: ServiceEntryStatus | null, workActive: boolean) => status?.state === 'WAITING'
    || status?.state === 'ADMITTED' && (status.mode === 'EMERGENCY' || status.mode === 'CORE' && workActive);

/* 계정 세션마다 처리기 하나를 두고 입장 중에도 페이지 내용을 유지한다. */
export function createServiceAdmissionFlow(onChange: (view: ServiceView) => void, { entryAllowed = true } = {}) {
    const session = currentSession();
    const identity = identityOf(useAuthStore.getState());
    const user = useAuthStore.getState().user;
    const owner = user?.id != null ? { userId: String(user.id), role: user.role } : `epoch:${session.epoch}`;
    let mounted = false;
    let view = initial;
    let currentStatus: ServiceEntryStatus | null = null;
    let generation = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let request: AbortController | null = null;
    const lifecycle = createAdmissionLifecycle();
    let resumeAction: ServiceStep | null = null;
    let coordinator: AdmissionPoller | null = null;
    let unsubscribe: (() => void) | undefined;
    let requested = false;
    let pendingNeeded = false;
    let workActive = false;
    const sameOwner = () => isCurrentSession(session.epoch) && identityOf(useAuthStore.getState()) === identity;
    const current = (run: number) => mounted && sameOwner() && generation === run;
    const emit = (patch: Partial<ServiceView>) => {
        if (!mounted || !sameOwner()) return;
        view = { ...view, ...patch };
        onChange(view);
    };
    const stop = () => { clearTimeout(timer); request?.abort(); request = null; };
    const clearCoordinator = () => { coordinator?.dispose(); coordinator = null; };
    const fetchStatus = (signal: AbortSignal) => service.status(signal).then(serviceEntryStatus);
    const schedule = (observedAt = Date.now()) => {
        clearTimeout(timer);
        if (!entryAllowed || !visible() || !currentStatus || !shouldPoll(currentStatus, workActive) || !sameOwner()) return;
        const timing = admissionPollingTiming(currentStatus);
        const { failures } = lifecycle;
        const delay = failures ? Math.min(timing.retryCapMs, timing.intervalMs * 2 ** Math.min(failures, 3))
            : Math.min(timing.heartbeatTimeoutSeconds * 1000 / 3, timing.intervalMs + Math.random() * 500);
        timer = setTimeout(() => void perform('poll'), Math.max(100, observedAt + delay - Date.now()));
    };
    const accept = (status: ServiceEntryStatus, observedAt = Date.now(), source = 'server', open = view.open) => {
        const previous = currentStatus;
        currentStatus = status;
        lifecycle.accept(status.state);
        if (status.continuityId !== previous?.continuityId || !coordinator) {
            clearCoordinator();
            if (live(status) && status.continuityId && source === 'server') coordinator = createAdmissionPollingCoordinator({ owner, campaignId: 'service-entry',
                ticket: status.continuityId, verifiedStatus: status, isCurrent: () => mounted && sameOwner(), isVisible: visible });
        }
        if (!live(status)) clearCoordinator();
        if (status.state === 'ADMITTED' || status.state === 'BYPASS') {
            requested = false;
            // 자동 재개되는 조회만 있었다면 다시 제출하라는 창을 남기지 않는다.
            if (completeServiceAdmission(session.epoch)?.resumingReadsOnly) open = false;
        }
        emit({ status, busy: false, error: null, open });
        schedule(observedAt);
    };
    const join = async (signal: AbortSignal) => {
        const verifiedJoin = async () => {
            if (signal.aborted || !sameOwner()) throw abortError();
            const existing = await fetchStatus(signal);
            if (signal.aborted || !sameOwner()) throw abortError();
            if (live(existing) || existing.state === 'BYPASS') return existing;
            return serviceEntryStatus(await service.join(signal));
        };
        // 첫 쿠키 생성만 별도 잠금을 사용하고 주기 조회는 공유 조정기를 사용한다.
        if (!globalThis.navigator?.locks?.request) return verifiedJoin();
        let entered = false;
        try {
            return await navigator.locks.request('reserve-service-entry-join', { signal }, () => {
                entered = true;
                return verifiedJoin();
            });
        } catch (cause) {
            const error = cause as { name?: string; admissionPollingTimeout?: boolean } | null;
            if (entered || signal.aborted || ['AbortError', 'TimeoutError'].includes(error?.name ?? '')
                || error?.admissionPollingTimeout || !sameOwner()) throw error;
            return verifiedJoin();
        }
    };
    async function perform(action: ServiceStep) {
        if (!entryAllowed || !mounted || !sameOwner()) return;
        if (!visible()) { resumeAction = action === 'restore' ? 'restore' : 'verify'; emit({ busy: false }); return; }
        if (!lifecycle.start(action)) return;
        const run = ++generation;
        stop();
        request = new AbortController();
        const signal = AbortSignal.any([request.signal, session.signal]);
        if (action !== 'poll' && action !== 'restore') emit({ busy: true, error: null });
        try {
            let result;
            if (action === 'cancel') {
                result = await readAdmissionStatus(signal => service.cancel(signal).then(serviceEntryStatus), { signal });
                if (!current(run)) throw abortError();
                requested = false;
                pendingNeeded = false;
                clearCoordinator();
                cancelServiceAdmission(session.epoch);
            } else if (action === 'join') {
                pendingNeeded = false;
                result = await readAdmissionStatus(join, { signal, ...currentStatus });
            } else {
                result = action === 'poll' && coordinator
                    ? await coordinator.read(fetchStatus, { signal, ...currentStatus })
                    : await readAdmissionStatus(fetchStatus, { signal, ...currentStatus });
                if (!current(run)) throw abortError();
                const status = serviceEntryStatus(result.status);
                const newWork = pendingNeeded;
                pendingNeeded = false;
                if (['NOT_JOINED', 'EXPIRED', 'CANCELLED'].includes(status.state)
                    && (newWork || action === 'restore' && status.mode === 'EMERGENCY' && status.state === 'NOT_JOINED')) {
                    result = await readAdmissionStatus(join, { signal, ...status });
                }
            }
            if (!current(run)) return;
            const status = serviceEntryStatus(result.status);
            const open = action === 'restore' && !requested
                ? status.state === 'WAITING' || status.mode === 'EMERGENCY' && !['BYPASS', 'ADMITTED'].includes(status.state)
                : view.open;
            accept(status, result.observedAt, result.source, open);
        } catch (error) {
            if (!current(run) || signal.aborted) return;
            lifecycle.fail();
            // 선택적 입장 기능의 초기 오류로 일반 페이지 탐색을 막지 않는다.
            if (action !== 'restore' || requested) emit({ busy: false, error });
            else emit({ busy: false });
            schedule();
        } finally {
            if (current(run)) { request = null; lifecycle.interrupt(); }
        }
    }
    const needed = () => {
        if (!mounted || !sameOwner()) return;
        requested = true;
        pendingNeeded = true;
        if (!entryAllowed) return;
        // 새 관문을 확인하는 중에는 직전 입장 성공을 다시 표시하지 않는다.
        emit({ open: true, busy: true, error: null, status: view.open || view.status?.state === 'WAITING' ? view.status : null });
        if (!request) void perform('needed');
    };
    const visibilityChanged = () => {
        if (!visible()) {
            if (request) resumeAction = lifecycle.step === 'restore' ? 'restore' : lifecycle.step === 'poll' ? 'poll' : 'verify';
            lifecycle.interrupt();
            ++generation;
            stop();
            emit({ busy: false });
        } else {
            const action = pendingNeeded ? 'needed' : resumeAction || (shouldPoll(currentStatus, workActive) ? 'poll' : null);
            resumeAction = null;
            if (action) void perform(action);
        }
    };
    const sessionAborted = () => {
        ++generation; lifecycle.stop(); stop(); clearCoordinator();
        if (mounted) { view = initial; onChange(view); }
    };
    return {
        mount() {
            mounted = true;
            unsubscribe = subscribeServiceAdmission(session.epoch, needed);
            document.addEventListener('visibilitychange', visibilityChanged);
            session.signal.addEventListener('abort', sessionAborted, { once: true });
            if (entryAllowed && !request) void perform('restore');
        },
        dispose() {
            mounted = false; ++generation; lifecycle.stop(); stop(); clearCoordinator(); unsubscribe?.();
            document.removeEventListener('visibilitychange', visibilityChanged);
            session.signal.removeEventListener('abort', sessionAborted);
        },
        close() { emit({ open: false }); },
        setWorkActive(value: boolean) {
            if (workActive === Boolean(value)) return;
            workActive = Boolean(value);
            if (!entryAllowed || !mounted || currentStatus?.state !== 'ADMITTED' || currentStatus.mode !== 'CORE') return;
            if (!workActive) {
                clearTimeout(timer);
                if (lifecycle.step === 'poll') { ++generation; lifecycle.interrupt(); stop(); emit({ busy: false }); }
                if (resumeAction === 'poll') resumeAction = null;
            } else if (visible() && !request) void perform('verify');
        },
        retry() {
            if (request) return;
            requested = true; pendingNeeded = true;
            emit({ open: true });
            void perform(['EXPIRED', 'CANCELLED', 'FULL', 'NOT_JOINED'].includes(currentStatus?.state ?? '') ? 'join' : 'needed');
        },
        cancel() { if (live(currentStatus)) void perform('cancel'); },
    };
}

export default function useServiceAdmission({ workActive = false, entryAllowed = true } = {}) {
    const identity = useAuthStore(identityOf);
    const scope = `${identity}:${entryAllowed}`;
    const [scopedView, setScopedView] = useState({ scope, view: initial });
    const flow = useRef<ReturnType<typeof createServiceAdmissionFlow> | null>(null);
    useLayoutEffect(() => {
        const next = createServiceAdmissionFlow(view => setScopedView({ scope: `${identity}:${entryAllowed}`, view }), { entryAllowed });
        flow.current = next;
        next.mount();
        return () => { next.dispose(); if (flow.current === next) flow.current = null; };
    }, [identity, entryAllowed]);
    useLayoutEffect(() => { flow.current?.setWorkActive(workActive); }, [identity, entryAllowed, workActive]);
    const close = useCallback(() => flow.current?.close(), []);
    const retry = useCallback(() => flow.current?.retry(), []);
    const cancel = useCallback(() => flow.current?.cancel(), []);
    const view = scopedView.scope === scope ? scopedView.view : initial;
    return { ...view, close, retry, cancel };
}
