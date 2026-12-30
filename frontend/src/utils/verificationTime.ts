export function formatTimer(seconds: number) {
    const minutes = String(Math.floor(seconds / 60)).padStart(2, '0');
    const rest = String(seconds % 60).padStart(2, '0');
    return `${minutes}:${rest}`;
}

// MFA의 LocalDateTime은 UTC예요. 오프셋이 있는 응답은 그대로 해석해요.
export function mfaDeadline(expiresAt?: string | null) {
    if (!expiresAt) return null;
    const time = Date.parse(/(?:Z|[+-]\d{2}:\d{2})$/i.test(expiresAt) ? expiresAt : expiresAt + 'Z');
    return Number.isFinite(time) ? time : null;
}
