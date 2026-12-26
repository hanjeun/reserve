import type { QueryClient } from '@tanstack/react-query';
import api from '../../api/axios';
import useAuthStore from '../../store/useAuthStore';

export default function localAiStatusQuery(memberId: number | undefined | null, sessionRevision: number) {
    return {
        queryKey: ['local-ai-status', memberId, sessionRevision],
        queryFn: ({ signal }: { signal: AbortSignal }) => api.get('/api/ai/status', { signal }),
        // 기동 직후 대화를 열어도 모델 준비가 끝나면 선택할 수 있게 해요.
        refetchInterval: ({ state }: { state: { data?: unknown; status: string } }) => {
            const status = state.data as { pilot?: boolean; localModelLoading?: boolean } | undefined;
            return import.meta.env.DEV && state.status === 'success' && status?.pilot === false && status.localModelLoading === true
                ? 5_000 : false;
        },
        retry: false,
        staleTime: 30_000,
    };
}

type CreditStatus = { providerName?: string | null; credits?: { fiveHoursUsed: number; weekUsed: number } | null };

// 설정에서 대화 기록을 열고 돌아오면 설정 진입 효과가 다시 실행되지 않아요.
export function refreshLocalAiCredits(client: QueryClient, memberId: number, sessionRevision: number) {
    const auth = useAuthStore.getState();
    if (!auth.isLoggedIn || auth.isLoggingOut || auth.authRestoring
        || auth.user?.id !== memberId || auth.sessionRevision !== sessionRevision) return;
    const { queryKey } = localAiStatusQuery(memberId, sessionRevision);
    const status = client.getQueryData<CreditStatus>(queryKey);
    if (status?.providerName && status.credits) return client.invalidateQueries({ queryKey, exact: true });
}
