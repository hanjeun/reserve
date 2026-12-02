const decode = value => Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), character => character.charCodeAt(0));
const encode = value => btoa(String.fromCharCode(...new Uint8Array(value))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export const mfaCredentialName = credential => credential.name === '외부 패스키' ? '다른 기기 패스키'
    : credential.name || (credential.kind === 'PASSKEY' ? '패스키' : '인증 앱');

async function requestCredential(publicKey, registration, signal, onPrompt) {
    const request = activeSignal => registration
        ? navigator.credentials.create({ publicKey, signal: activeSignal })
        : navigator.credentials.get({ publicKey, signal: activeSignal });
    if (!onPrompt) return request(signal);

    const prompt = new AbortController();
    const active = signal ? AbortSignal.any([signal, prompt.signal]) : prompt.signal;
    active.throwIfAborted();
    let rejectPending;
    const cancelled = new Promise((_, reject) => { rejectPending = () => reject(active.reason); });
    active.addEventListener('abort', rejectPending, { once: true });
    // 브라우저가 시간 힌트나 중단을 늦게 처리해도 지난 인증을 제출하지 않아요.
    const limit = publicKey.timeout > 0 ? Math.min(publicKey.timeout, 120_000) : 120_000;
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

export async function performPasskey(json, registration, signal, onPrompt) {
    if (!window.isSecureContext || !window.PublicKeyCredential
        || typeof navigator.credentials?.[registration ? 'create' : 'get'] !== 'function') throw new Error('이 브라우저에서 패스키를 사용할 수 없어요.');
    const options = JSON.parse(json);
    const publicKey = options.publicKey;
    if (!publicKey) throw new Error('패스키 요청을 확인하지 못했어요.');
    publicKey.challenge = decode(publicKey.challenge);
    if (registration) {
        publicKey.user.id = decode(publicKey.user.id);
        publicKey.hints ??= ['client-device'];
    }
    for (const name of ['allowCredentials', 'excludeCredentials']) {
        if (publicKey[name]) publicKey[name] = publicKey[name].map(value => ({ ...value, id: decode(value.id) }));
    }
    let credential;
    try {
        credential = await requestCredential(publicKey, registration, signal, onPrompt);
    } catch (failure) {
        if (failure?.name === 'SecurityError') {
            throw new DOMException('현재 주소에서 패스키를 사용할 수 없어요. 앱 주소를 확인한 뒤 다시 시도해주세요.', 'SecurityError');
        }
        if (registration && failure?.name === 'InvalidStateError') {
            throw new DOMException('이미 등록된 패스키예요. 기존 키를 사용하거나 다른 저장 위치를 선택해주세요.', 'InvalidStateError');
        }
        throw failure;
    }
    if (!credential) throw new Error('패스키 인증을 취소했어요.');
    const response = { clientDataJSON: encode(credential.response.clientDataJSON) };
    if (registration) {
        response.attestationObject = encode(credential.response.attestationObject);
        response.transports = credential.response.getTransports?.() || [];
    } else {
        response.authenticatorData = encode(credential.response.authenticatorData);
        response.signature = encode(credential.response.signature);
        response.userHandle = credential.response.userHandle ? encode(credential.response.userHandle) : null;
    }
    return JSON.stringify({ id: credential.id, rawId: encode(credential.rawId), type: credential.type,
        authenticatorAttachment: credential.authenticatorAttachment, response, clientExtensionResults: credential.getClientExtensionResults() });
}
