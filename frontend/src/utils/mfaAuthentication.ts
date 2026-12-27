import api from '../api/axios';
import { performPasskey } from './passkey';
import { assertCurrentSession, currentSession } from '../api/sessionScope';
import type memberService from '../services/memberService';

type MfaState = {
    epoch?: number;
    reference?: string | null;
    verificationPending?: boolean;
    enrollmentPending?: boolean;
    issued?: boolean;
    offerBrowserRegistration?: boolean;
    browserRegistrationAvailable?: boolean;
};
export type MfaView = {
    mfaRequired: boolean; enrollmentRequired: boolean; verified: boolean;
    passkeyAvailable: boolean; totpAvailable: boolean; emailAvailable: boolean; recoveryCodeAvailable: boolean;
    purpose: 'LOGIN' | 'RISK_LOGIN' | 'MANAGE' | 'PASSKEY_LOGIN' | 'ACCOUNT_RECOVERY';
    expiresAt: string; canDeferEnrollment: boolean; completionId: string | null; rememberedBrowser: boolean; passkeyOnly: boolean;
};
type ProofKind = 'TOTP' | 'PASSKEY' | 'BACKUP' | 'EMAIL';
type Enrollment = { codes: string[]; recovered?: boolean };
type TotpRegistration = { code: string; loginRequired?: boolean };
type PasskeyRegistration = { credential: string; name?: string; loginRequired?: boolean };
type PromptHandler = NonNullable<Parameters<typeof performPasskey>[3]>;
type PasskeyArgs = [signal?: AbortSignal, state?: MfaState, onPrompt?: PromptHandler, loginRequired?: boolean];
type MfaFailure = { name: string; status?: number; isSessionExpired?: boolean; isStaleSession?: boolean };
type UserAgentHints = { platform?: string; mobile?: boolean; brands?: { brand: string }[] };
type Member = Awaited<ReturnType<typeof memberService.getMe>>;

const config = (signal?: AbortSignal) => ({ skipAuthRefresh: true, signal });

// 등록 환경의 표시 이름이며 기기 식별이나 패스키 저장 위치의 증명으로 사용하지 않아요.
function registrationName(credential: string): string {
    try {
        const attachment: string = JSON.parse(credential).authenticatorAttachment;
        if (!['platform', 'cross-platform'].includes(attachment)) return '패스키';
        const browser: Navigator & { userAgentData?: UserAgentHints } = globalThis.navigator;
        const ua = browser?.userAgent || '';
        const hints = browser?.userAgentData;
        const platform = hints?.platform || '';
        const mobile = hints?.mobile === true || /Android|iPhone|iPad|iPod|Mobile/i.test(ua)
            || /Android|iOS/i.test(platform) || /Macintosh/i.test(ua) && browser.maxTouchPoints > 1;
        const pc = /Windows NT|Macintosh|X11|CrOS|Linux/i.test(ua) || /Windows|macOS|Linux|Chrome OS/i.test(platform);
        if (attachment === 'cross-platform' && !mobile) return '다른 기기 패스키';
        if (!mobile && !pc) return '패스키';
        const brands = Array.isArray(hints?.brands) ? hints.brands.map(value => value.brand) : [];
        const label = ([
            ['Edge', /Edg(?:e|A|iOS)?\//i, 'Microsoft Edge'],
            ['Samsung Internet', /SamsungBrowser\//i, 'Samsung Internet'],
            ['Opera', /OPR\/|OPiOS\//i, 'Opera'],
            ['Firefox', /Firefox\/|FxiOS\//i, 'Firefox'],
            ['Chrome', /Chrome\/|CriOS\//i, 'Google Chrome'],
            ['Safari', /Safari\//i, 'Safari'],
        ] satisfies [string, RegExp, string][]).find(([, pattern, brand]) => pattern.test(ua) || brands.includes(brand))?.[0];
        const device = mobile ? '모바일' : 'PC';
        const environment = label ? `${device} · ${label}` : `${device} 패스키`;
        return attachment === 'cross-platform' ? `${environment}에서 등록` : environment;
    } catch { return '패스키'; }
}

const ambiguousVerification = (failure: MfaFailure) => !failure?.isSessionExpired && !failure?.isStaleSession
    && !['AbortError', 'NotAllowedError', 'CanceledError'].includes(failure?.name)
    && (failure?.status == null || failure.status === 408 || failure.status >= 500 && failure.status <= 599);

async function verificationStatus(state: MfaState, signal?: AbortSignal): Promise<MfaView | null> {
    assertCurrentSession(state.epoch!);
    signal?.throwIfAborted();
    const result = await api.post<MfaView>('/api/auth/mfa/status', undefined, config(signal));
    assertCurrentSession(state.epoch!);
    signal?.throwIfAborted();
    if (!state.reference || result?.completionId !== state.reference) {
        const failure = new Error('인증 요청이 바뀌었어요. 인증을 다시 시작해주세요.');
        failure.name = 'MfaRequestChangedError';
        throw failure;
    }
    state.verificationPending = false;
    return result.verified === true ? result : null;
}

export async function verifyMfaProof(kind: ProofKind, proof: string, signal?: AbortSignal, state: MfaState = {}): Promise<MfaView> {
    state.epoch ??= currentSession().epoch;
    assertCurrentSession(state.epoch);
    signal?.throwIfAborted();
    if (state.verificationPending) {
        const verified = await verificationStatus(state, signal);
        if (verified) return verified;
    }
    const recoverable = /^[a-f0-9]{64}$/.test(state.reference || '');
    state.verificationPending = recoverable;
    try {
        const result = await api.post<MfaView>('/api/auth/mfa/verify', { kind, proof }, config(signal));
        assertCurrentSession(state.epoch);
        signal?.throwIfAborted();
        state.verificationPending = false;
        return result;
    } catch (failure) {
        assertCurrentSession(state.epoch);
        signal?.throwIfAborted();
        if (!ambiguousVerification(failure as MfaFailure)) state.verificationPending = false;
        else if (recoverable) {
            // 일회용 증명을 다시 보내지 않고 같은 요청의 서버 확인만 복원한다.
            try {
                const verified = await verificationStatus(state, signal);
                if (verified) return verified;
            } catch { assertCurrentSession(state.epoch); signal?.throwIfAborted(); }
        }
        throw failure;
    }
}

async function enrollmentStatus(state: MfaState, signal?: AbortSignal): Promise<Enrollment | null> {
    const result = await verificationStatus(state, signal);
    state.enrollmentPending = false;
    return result?.purpose === 'LOGIN' && result.enrollmentRequired === false ? { codes: [], recovered: true } : null;
}

export function confirmMfaEnrollment(kind: 'totp', body: TotpRegistration, signal?: AbortSignal, state?: MfaState): Promise<Enrollment>;
export function confirmMfaEnrollment(kind: 'passkey', body: PasskeyRegistration, signal?: AbortSignal, state?: MfaState): Promise<Enrollment>;
export async function confirmMfaEnrollment(kind: 'totp' | 'passkey', body: TotpRegistration | PasskeyRegistration,
    signal?: AbortSignal, state: MfaState = {}): Promise<Enrollment> {
    if (!['totp', 'passkey'].includes(kind)) throw new Error('인증 수단을 확인해주세요.');
    state.epoch ??= currentSession().epoch;
    assertCurrentSession(state.epoch);
    signal?.throwIfAborted();
    if (state.enrollmentPending) {
        const restored = await enrollmentStatus(state, signal);
        if (restored) return restored;
    }
    const recoverable = /^[a-f0-9]{64}$/.test(state.reference || '');
    state.enrollmentPending = recoverable;
    try {
        const result = await api.post<Enrollment>('/api/auth/mfa/' + kind + '/confirm', body, config(signal));
        assertCurrentSession(state.epoch);
        signal?.throwIfAborted();
        state.enrollmentPending = false;
        return result;
    } catch (failure) {
        assertCurrentSession(state.epoch);
        signal?.throwIfAborted();
        if (!ambiguousVerification(failure as MfaFailure)) state.enrollmentPending = false;
        else if (recoverable) {
            try {
                const restored = await enrollmentStatus(state, signal);
                if (restored) return restored;
            } catch { assertCurrentSession(state.epoch); signal?.throwIfAborted(); }
        }
        throw failure;
    }
}

export function authenticateWithPasskey(registration: true, ...args: PasskeyArgs): Promise<Enrollment>;
export function authenticateWithPasskey(registration: false, ...args: PasskeyArgs): Promise<MfaView>;
export function authenticateWithPasskey(registration: boolean, ...args: PasskeyArgs): Promise<MfaView | Enrollment>;
export async function authenticateWithPasskey(registration: boolean, signal?: AbortSignal, state: MfaState = {},
    onPrompt?: PromptHandler, loginRequired?: boolean): Promise<MfaView | Enrollment> {
    const session = currentSession();
    const activeSignal = signal ? AbortSignal.any([signal, session.signal]) : session.signal;
    state.epoch ??= session.epoch;
    assertCurrentSession(state.epoch);
    try {
        if (registration && state.enrollmentPending) {
            const restored = await enrollmentStatus(state, activeSignal);
            if (restored) return restored;
        }
        if (!registration && state.verificationPending) {
            const verified = await verificationStatus(state, activeSignal);
            if (verified) return verified;
        }
        const options = await api.post<string>('/api/auth/mfa/passkey/options', { registration }, config(activeSignal));
        assertCurrentSession(session.epoch);
        activeSignal.throwIfAborted();
        const credential = await performPasskey(options, registration, activeSignal, onPrompt);
        assertCurrentSession(session.epoch);
        activeSignal.throwIfAborted();
        return registration
            ? await confirmMfaEnrollment('passkey', { credential, name: registrationName(credential),
                ...(loginRequired !== undefined && { loginRequired }) }, activeSignal, state)
            : await verifyMfaProof('PASSKEY', credential, activeSignal, state);
    } catch (failure) {
        assertCurrentSession(session.epoch);
        throw failure;
    }
}

export async function finishMfaSession(signal?: AbortSignal, defer = false, completion: MfaState = {}): Promise<Member> {
    const session = currentSession();
    completion.epoch ??= session.epoch;
    assertCurrentSession(completion.epoch);
    signal?.throwIfAborted();
    if (!completion.issued) {
        try {
            const result = await api.post<{ browserRegistration?: 'AVAILABLE'; browser?: string } | null>(defer ? '/api/auth/mfa/defer' : '/api/auth/mfa/finish',
                !defer && completion.reference
                    ? { completionId: completion.reference,
                        ...(completion.offerBrowserRegistration ? { offerBrowserRegistration: true } : {}) } : undefined, config(signal));
            completion.browserRegistrationAvailable = result?.browserRegistration === 'AVAILABLE';
        } catch (failure) {
            assertCurrentSession(completion.epoch);
            signal?.throwIfAborted();
            if (defer || !completion.reference || (failure as MfaFailure)?.isSessionExpired || (failure as MfaFailure)?.isStaleSession) throw failure;
            // 응답이 끊겨도 같은 요청이 발급한 현재 세션만 완료로 확인한다.
            try { await api.post<void>('/api/auth/mfa/completion', { completionId: completion.reference }, config(signal)); }
            catch { throw failure; }
        }
        assertCurrentSession(completion.epoch);
        signal?.throwIfAborted();
        completion.issued = true;
    }
    assertCurrentSession(session.epoch);
    signal?.throwIfAborted();
    return api.get<Member>('/api/member/me', config(signal));
}
