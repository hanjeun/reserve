import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import useAuthStore from '../../store/useAuthStore';
import useMemberPlan from '../../hooks/useMemberPlan';
import { hasAiHistory } from '../../utils/localAiHistory';
import localAiStatusQuery from './localAiStatusQuery';

export default function useAiAccess(user, isSettings) {
    const memberId = user?.id;
    const sessionRevision = useAuthStore(state => state.sessionRevision);
    const settled = useAuthStore(state => state.isLoggedIn && !state.authRestoring && !state.isLoggingOut);
    const admin = user?.role === 'ADMIN';
    const preview = import.meta.env.DEV && user?.role === 'BUSINESS' && settled;
    const { data: plan } = useMemberPlan(preview);
    const localPro = preview && plan?.business === true && plan.pro === true;
    const canCheckAssistant = settled && memberId != null && (admin || localPro);
    const { data: status, error: statusError, isFetching: checkingStatus, refetch: refreshStatus } = useQuery({
        ...localAiStatusQuery(memberId, sessionRevision),
        enabled: canCheckAssistant,
    });
    useEffect(() => {
        if (isSettings && canCheckAssistant) void refreshStatus({ cancelRefetch: false });
    }, [isSettings, canCheckAssistant, refreshStatus]);
    const statusCode = statusError?.response?.status ?? statusError?.status;
    const denied = [401, 403, 404].includes(statusCode);
    const allowed = canCheckAssistant && !denied && (admin
        ? status?.pilot === true || (import.meta.env.DEV && (typeof status?.available === 'boolean' || Boolean(statusError)))
        : localPro && status?.pilot === false && status?.providerName == null && Boolean(status?.credits));
    const canSend = allowed && status?.available === true && !statusError;
    const localReadOnly = import.meta.env.DEV && admin && canCheckAssistant && (statusCode === 404 || (allowed && status?.available === false));
    const { data: hasHistory } = useQuery({
        queryKey: ['local-ai-history-exists', memberId, sessionRevision],
        queryFn: () => hasAiHistory(memberId),
        enabled: localReadOnly || (allowed && !canSend),
        refetchOnWindowFocus: true,
        retry: false,
    });
    const assistantAvailable = Boolean(canSend || localReadOnly || (allowed && hasHistory));
    return { memberId, sessionRevision, canCheckAssistant, status, statusError, checkingStatus,
        canSend, localReadOnly, allowed, assistantAvailable, hasHistory, localPro, admin };
}
