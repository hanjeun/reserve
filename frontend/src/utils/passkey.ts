type PromptHandler = (prompt: AbortController | null) => void;
type Descriptor = Omit<PublicKeyCredentialDescriptor, 'id'> & { id: string };
type Challenge = Omit<PublicKeyCredentialRequestOptions, 'challenge' | 'allowCredentials'> & {
    challenge: string; allowCredentials?: Descriptor[]; excludeCredentials?: Descriptor[]; hints?: string[];
};
type Enrollment = Omit<PublicKeyCredentialCreationOptions, 'challenge' | 'excludeCredentials' | 'user'> & {
    user: PublicKeyCredentialUserEntityJSON;
};
type PasskeyRequest = { registration: true; publicKey: PublicKeyCredentialCreationOptions }
    | { registration: false; publicKey: PublicKeyCredentialRequestOptions };
type CredentialResponse = {
    clientDataJSON: string; attestationObject?: string; transports?: string[];
    authenticatorData?: string; signature?: string; userHandle?: string | null;
};

const decode = (value: string) => Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), character => character.charCodeAt(0));
const encode = (value: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(value))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export const mfaCredentialName = (credential: { name?: string | null; kind: string }) => credential.name === '외부 패스키' ? '다른 기기 패스키'
    : credential.name || (credential.kind === 'PASSKEY' ? '패스키' : '인증 앱');

async function requestCredential(options: PasskeyRequest, signal?: AbortSignal, onPrompt?: PromptHandler) {
    const request = (activeSignal?: AbortSignal) => options.registration
        ? navigator.credentials.create({ publicKey: options.publicKey, signal: activeSignal })
        : navigator.credentials.get({ publicKey: options.publicKey, signal: activeSignal });
    if (!onPrompt) return request(signal);

    const prompt = new AbortController();
    const active = signal ? AbortSignal.any([signal, prompt.signal]) : prompt.signal;
    active.throwIfAborted();
    let rejectPending!: () => void;
    const cancelled = new Promise<never>((_, reject) => { rejectPending = () => reject(active.reason); });
    active.addEventListener('abort', rejectPending, { once: true });
    // 브라우저가 시간 힌트나 중단을 늦게 처리해도 지난 인증을 제출하지 않아요.
    const timeout = options.publicKey.timeout ?? 0;
    const limit = timeout > 0 ? Math.min(timeout, 120_000) : 120_000;
    const timer = setTimeout(() => prompt.abort(new DOMException('패스키 인증 시간이 지났어요. 다시 시도해주세요.', 'TimeoutError')), limit);
    try {
        onPrompt(prompt);
        const credential = await Promise.race([request(active), cancelled]);
        active.throwIfAborted();
        return credential;
    } finally {
        clearTimeout(timer);
        active.removeEventListener('abort', rejectPending);
        onPrompt(null);
    }
}

export async function performPasskey(json: string, registration: boolean, signal?: AbortSignal, onPrompt?: PromptHandler) {
    if (!window.isSecureContext || !window.PublicKeyCredential
        || typeof navigator.credentials?.[registration ? 'create' : 'get'] !== 'function') throw new Error('이 브라우저에서 패스키를 사용할 수 없어요.');
    const options: { publicKey?: Challenge | (Challenge & Enrollment) } = JSON.parse(json);
    const raw = options.publicKey;
    if (!raw || (registration && !('user' in raw))) throw new Error('패스키 요청을 확인하지 못했어요.');
    const { challenge, allowCredentials, excludeCredentials, ...rest } = raw;
    const descriptor = (value: Descriptor) => ({ ...value, id: decode(value.id) });
    const decoded = {
        challenge: decode(challenge),
        ...(allowCredentials && { allowCredentials: allowCredentials.map(descriptor) }),
        ...(excludeCredentials && { excludeCredentials: excludeCredentials.map(descriptor) }),
    };
    const request: PasskeyRequest = registration && 'user' in raw
        ? { registration: true, publicKey: { ...raw, ...decoded, user: { ...raw.user, id: decode(raw.user.id) },
            hints: raw.hints ?? ['client-device'] } as PublicKeyCredentialCreationOptions }
        : { registration: false, publicKey: { ...rest, ...decoded } };
    let credential: PublicKeyCredential | null;
    try {
        credential = await requestCredential(request, signal, onPrompt) as PublicKeyCredential | null;
    } catch (failure) {
        const name = typeof failure === 'object' && failure && 'name' in failure ? failure.name : null;
        if (name === 'SecurityError') {
            throw new DOMException('현재 주소에서 패스키를 사용할 수 없어요. 앱 주소를 확인한 뒤 다시 시도해주세요.', 'SecurityError');
        }
        if (registration && name === 'InvalidStateError') {
            throw new DOMException('이미 등록된 패스키예요. 기존 키를 사용하거나 다른 저장 위치를 선택해주세요.', 'InvalidStateError');
        }
        throw failure;
    }
    if (!credential) throw new Error('패스키 인증을 취소했어요.');
    const response: CredentialResponse = { clientDataJSON: encode(credential.response.clientDataJSON) };
    if (registration) {
        const attestation = credential.response as AuthenticatorAttestationResponse;
        response.attestationObject = encode(attestation.attestationObject);
        response.transports = attestation.getTransports?.() || [];
    } else {
        const assertion = credential.response as AuthenticatorAssertionResponse;
        response.authenticatorData = encode(assertion.authenticatorData);
        response.signature = encode(assertion.signature);
        response.userHandle = assertion.userHandle ? encode(assertion.userHandle) : null;
    }
    return JSON.stringify({ id: credential.id, rawId: encode(credential.rawId), type: credential.type,
        authenticatorAttachment: credential.authenticatorAttachment, response, clientExtensionResults: credential.getClientExtensionResults() });
}
