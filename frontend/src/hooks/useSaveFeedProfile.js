import { useMutation, useQueryClient } from '@tanstack/react-query';
import { feedKeys, invalidateFeed } from './feedQueries';
import useMessage from './useMessage';
import feedService from '../services/feedService';
import { assertCurrentSession } from '../api/sessionScope';
import useAuthStore from '../store/useAuthStore';
import { reviewKeys } from './queryKeys';
import { isEditVersion } from '../utils/assistantEditVersion';

/* 첫 글쓰기와 마이페이지에서 같은 프로필을 편집한다. */
export default function useSaveFeedProfile(onSaved, guard) {
    const client = useQueryClient();
    const { message } = useMessage();
    return useMutation({
        ...(guard && { networkMode: 'always', retry: false, gcTime: 0 }),
        mutationFn: async values => {
            assertCurrentSession(values.session);
            const activityVisibility = values.activityVisibility && Object.fromEntries(Object.entries(values.activityVisibility)
                .map(([activity, audience]) => [activity, audience === 'INHERIT' ? null : audience]));
            const data = { nickname: values.nickname.trim(), bio: values.bio?.trim() || '',
                visibility: values.visibility, resetPhoto: values.resetPhoto === true,
                ...(values.expectedVersion != null && { expectedVersion: values.expectedVersion }),
                ...(activityVisibility && { activityVisibility }),
                ...(typeof values.acceptsDirectMessages === 'boolean' && { acceptsDirectMessages: values.acceptsDirectMessages }) };
            if (guard) {
                if (data.expectedVersion !== 'new' && !isEditVersion(data.expectedVersion)) {
                    throw new Error('최신 프로필을 확인할 수 없어요. 마이페이지에서 다시 확인해 주세요.');
                }
                if (!await guard.approve(data, values.avatarFile) || !guard.current()) throw new DOMException('저장을 중단했어요.', 'AbortError');
                assertCurrentSession(values.session);
            }
            const saved = await feedService.saveProfile(data, values.avatarFile)
                .finally(() => assertCurrentSession(values.session));
            if (guard && !guard.matches(saved, data, values.avatarFile)) {
                throw Object.assign(new Error('저장 결과를 확인할 수 없어요.'), { isResponseUnconfirmed: true });
            }
            return saved;
        },
        onSuccess: async (data, values) => {
            assertCurrentSession(values.session);
            client.setQueryData(feedKeys.profile(), data);
            await Promise.all([
                invalidateFeed(client),
                client.invalidateQueries({ queryKey: reviewKeys.all() }),
                useAuthStore.getState().checkAuth(true),
            ]);
            assertCurrentSession(values.session);
            if (guard && !guard.current()) return;
            message.success('프로필을 저장했어요.');
            onSaved?.(data);
        },
        onError: error => {
            if (error.isStaleSession) return;
            if (error.status === 409) void client.invalidateQueries({ queryKey: feedKeys.profile() });
            if (guard) guard.onError(error);
            else message.error(error.message);
        },
    });
}
