export function isEditVersion(value: unknown): value is string {
    return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
}

export function isNewsRevision(value: unknown): value is number {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

// 최초 생성 표시는 프로필이 없는 경우에만 허용해요.
export function profileEditVersion(profile: { readonly editVersion?: unknown } | null | undefined) {
    if (profile == null) return 'new';
    return isEditVersion(profile.editVersion) ? profile.editVersion : undefined;
}
