import type { Profile } from '../services/feedService';

type ProfileDraft = Partial<Pick<Profile, 'nickname' | 'bio' | 'visibility' | 'acceptsDirectMessages'>> & {
    activityVisibility?: Record<string, string | null>;
    resetPhoto?: boolean;
    expectedVersion?: string;
};

export function profileFields(profile?: Profile | null) {
    return {
        nickname: profile?.nickname ?? '',
        bio: profile?.bio ?? '',
        visibility: profile?.publicId && !profile.visibility ? undefined : profile?.visibility ?? 'PRIVATE',
    };
}

// 변경 비교와 API에 보내는 값은 공백·활동별 상속을 똑같이 처리해요.
export function profilePayload(values: ProfileDraft) {
    const activityVisibility = values.activityVisibility && Object.fromEntries(Object.entries(values.activityVisibility)
        .map(([activity, audience]) => [activity, audience === 'INHERIT' ? null : audience]));
    return {
        nickname: values.nickname?.trim() ?? '', bio: values.bio?.trim() ?? '',
        visibility: values.visibility, resetPhoto: values.resetPhoto === true,
        ...(values.expectedVersion != null && { expectedVersion: values.expectedVersion }),
        ...(activityVisibility && { activityVisibility }),
        ...(typeof values.acceptsDirectMessages === 'boolean' && { acceptsDirectMessages: values.acceptsDirectMessages }),
    };
}

export function profileChanged(saved: ProfileDraft, values?: ProfileDraft) {
    if (!values) return false;
    const before = profilePayload(saved);
    const next = profilePayload(values);
    return next.nickname !== before.nickname || next.bio !== before.bio || next.visibility !== before.visibility
        || (next.acceptsDirectMessages != null && next.acceptsDirectMessages !== before.acceptsDirectMessages)
        || Object.entries(next.activityVisibility ?? {}).some(([key, value]) => value !== (before.activityVisibility?.[key] ?? null));
}
