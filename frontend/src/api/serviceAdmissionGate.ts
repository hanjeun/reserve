import { assertCurrentSession, currentSession } from './sessionScope';
import { canonicalApiPath } from './apiVersion';

type Request = { method?: string; url?: string; _sessionEpoch: number };
type AdmissionNotice = { code?: string; mode?: string };
type Listener = (notice: AdmissionNotice) => void;
type Waiter = { resolve: () => void; reject: (error: Error) => void };

const listeners = new Set<Listener>();
const waiters = new Set<Waiter>();
let scope = currentSession().epoch;
let blocked = new Set<string>();
let pending = false;
let reason: AdmissionNotice | null = null;
const keyOf = (config: Request) => `${(config.method || 'get').toUpperCase()} ${canonicalApiPath(config.url)}`;

export class ServiceAdmissionRequiredError extends Error {
    readonly isServiceAdmissionRequired = true;

    constructor(message = '입장 후 다시 시도해주세요.') {
        super(message);
        this.name = 'ServiceAdmissionRequiredError';
    }
}

function align(epoch: number) {
    assertCurrentSession(epoch);
    if (scope === epoch) return;
    for (const waiter of [...waiters]) waiter.reject(new ServiceAdmissionRequiredError('계정이 변경되어 입장 확인을 취소했어요.'));
    scope = epoch;
    blocked = new Set();
    pending = false;
    reason = null;
}

export function observeServiceAdmission(config: Request, data: AdmissionNotice | null | undefined) {
    align(config._sessionEpoch);
    if (data?.code !== 'SERVICE_ADMISSION_REQUIRED' && data?.code !== 'SERVICE_ADMISSION_UNAVAILABLE') return false;
    blocked.add(keyOf(config));
    pending = true;
    reason = data;
    listeners.forEach(listener => listener(data));
    return true;
}

export function subscribeServiceAdmission(epoch: number, listener: Listener) {
    align(epoch);
    listeners.add(listener);
    if (pending && reason) listener(reason);
    return () => listeners.delete(listener);
}

export function isServiceAdmissionBlocked(config: Request) {
    align(config._sessionEpoch);
    return pending && blocked.has(keyOf(config));
}

export function notifyServiceAdmission(config: Request) {
    align(config._sessionEpoch);
    const notice = reason;
    if (pending && notice) listeners.forEach(listener => listener(notice));
}

export function waitForServiceAdmission(epoch: number, signal?: AbortSignal) {
    align(epoch);
    if (!pending) return Promise.resolve();
    return new Promise<void>((resolve, reject) => {
        const finish = (error?: Error) => {
            signal?.removeEventListener('abort', aborted);
            waiters.delete(waiter);
            if (error) reject(error); else resolve();
        };
        const aborted = () => finish(new DOMException('입장 확인을 중단했어요.', 'AbortError'));
        const waiter = { resolve: () => finish(), reject: finish };
        if (signal?.aborted) { aborted(); return; }
        signal?.addEventListener('abort', aborted, { once: true });
        waiters.add(waiter);
    });
}

export function completeServiceAdmission(epoch: number) {
    align(epoch);
    const resumingReadsOnly = waiters.size > 0 && [...blocked].every(key => /^(GET|HEAD) /.test(key));
    pending = false;
    blocked.clear();
    reason = null;
    for (const waiter of [...waiters]) waiter.resolve();
    return { resumingReadsOnly };
}

export function cancelServiceAdmission(epoch: number) {
    align(epoch);
    pending = false;
    blocked.clear();
    reason = null;
    for (const waiter of [...waiters]) waiter.reject(new ServiceAdmissionRequiredError('입장 대기를 취소했어요.'));
}
