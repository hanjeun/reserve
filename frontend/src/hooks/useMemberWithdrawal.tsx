import { useState, useRef, useLayoutEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { ExclamationCircleOutlined } from '../components/common/icons';
import useMessage from './useMessage';
import useAuthStore from '../store/useAuthStore';
import { memberService, type MemberRole } from '../services';
import { withdrawalLoginMethods } from '../services/withdrawalRecoveryService';
import { canWithdrawMember } from '../utils/lifecycleReadiness';
import { handleApiError } from '../utils/errorHandler';
import { colors } from '../styles/tokens';

type WithdrawalRequest = {
    scope: string; sessionRevision: number; memberId: number; role: MemberRole;
    phase: 'confirm' | 'checking' | 'recovery' | 'deleting';
};

/* 탈퇴 실행 시 계정·역할 세션과 미결 작업을 확인한다. */
export default function useMemberWithdrawal() {
    const navigate = useNavigate();
    const queryClient = useQueryClient();
    const { user, logout, sessionRevision } = useAuthStore();
    const { message, confirm } = useMessage();
    const [withdrawState, setWithdrawState] = useState<{ scope: string | null; checking: boolean }>({ scope: null, checking: false });
    const [recoveryScope, setRecoveryScope] = useState<string | null>(null);
    const [recoveryMounted, setRecoveryMounted] = useState(false);
    const withdrawRequestRef = useRef<WithdrawalRequest | null>(null);
    const withdrawalMountedRef = useRef(false);
    const withdrawScope = `${user?.id}:${user?.role}:${sessionRevision}`;
    const withdrawChecking = withdrawState.scope === withdrawScope && withdrawState.checking;

    useLayoutEffect(() => {
        withdrawalMountedRef.current = true;
        return () => {
            withdrawalMountedRef.current = false;
            withdrawRequestRef.current = null;
        };
    }, [withdrawScope]);

    const handleDeleteAccount = () => {
        const auth = useAuthStore.getState();
        if (!withdrawalMountedRef.current || !auth.isLoggedIn || user?.id == null || !user?.role
            || auth.sessionRevision !== sessionRevision || auth.user?.id !== user.id || auth.user?.role !== user.role
            || withdrawRequestRef.current?.scope === withdrawScope || recoveryScope === withdrawScope) return;
        const request: WithdrawalRequest = { scope: withdrawScope, sessionRevision, memberId: user.id, role: user.role, phase: 'confirm' };
        withdrawRequestRef.current = request;
        const isCurrent = () => {
            const current = useAuthStore.getState();
            return withdrawalMountedRef.current && withdrawRequestRef.current === request && current.isLoggedIn
                && current.sessionRevision === request.sessionRevision
                && current.user?.id === request.memberId && current.user?.role === request.role;
        };
        confirm({
            title: '회원 탈퇴',
            icon: <ExclamationCircleOutlined style={{ color: colors.error.main }} />,
            // 문장 단위 줄바꿈은 useMessage의 confirm 래퍼가 처리한다 — 여기선 평범한 문자열이면 된다.
            content: '로그인·연락·위치 정보는 제거되고 계정은 즉시 사용할 수 없게 돼요. 거래·환불·분쟁 대응에 필요한 기록은 비식별 상태로 보존돼요. 정말 탈퇴할까요?',
            okText: '탈퇴하기',
            cancelText: '취소',
            okButtonProps: { danger: true },
            centered: true,
            transitionName: 'reserve-modal-fade',
            afterClose: () => {
                if (!isCurrent() || request.phase !== 'recovery') return;
                // 이전 확인 창이 닫혀야 다음 창이 실행 도구에 초점을 돌려줄 수 있다.
                setRecoveryMounted(true);
                setRecoveryScope(withdrawScope);
                withdrawRequestRef.current = null;
            },
            onCancel: () => {
                if (isCurrent() && request.phase !== 'deleting') {
                    setWithdrawState({ scope: withdrawScope, checking: false });
                    withdrawRequestRef.current = null;
                }
            },
            onOk: async () => {
                // 확인 전에는 조회도 시작하지 않는다. 이전 세션의 확인창은 현재 계정을 탈퇴시킬 수 없다.
                if (!isCurrent() || request.phase !== 'confirm') return;
                request.phase = 'checking';
                setWithdrawState({ scope: withdrawScope, checking: true });
                try {
                    const readiness = await memberService.getWithdrawalReadiness();
                    if (!isCurrent()) return;
                    if (typeof readiness?.canWithdraw !== 'boolean') {
                        message.error('탈퇴 준비 상태를 확인하지 못했어요. 잠시 후 다시 시도해주세요.');
                        return;
                    }
                    if (!canWithdrawMember(readiness)) {
                        message.warning(
                            `먼저 처리할 항목이 있어요. 운영 중 가게 ${readiness?.openStores ?? 0}곳, ` +
                            `예약 ${readiness?.unresolvedReservations ?? 0}건, 환불 ${readiness?.unresolvedRefunds ?? 0}건, ` +
                            `결제 확인 ${readiness?.openPaymentIssues ?? 0}건, 웹훅 ${readiness?.unfinishedWebhooks ?? 0}건`
                        );
                        return;
                    }
                    if (readiness.recoveryEnabled) {
                        await queryClient.prefetchQuery(withdrawalLoginMethods(request.memberId, request.sessionRevision));
                        if (!isCurrent()) return;
                        request.phase = 'recovery';
                        setWithdrawState({ scope: withdrawScope, checking: false });
                        return;
                    }
                    request.phase = 'deleting';
                    await memberService.deleteMember();
                    if (!isCurrent()) return;
                    withdrawRequestRef.current = null;
                    finishWithdrawal();
                } catch (err) {
                    if (isCurrent()) handleApiError(err, message, request.phase === 'deleting'
                        ? '탈퇴에 실패했어요' : '탈퇴 준비 상태를 확인하지 못했어요');
                } finally {
                    if (isCurrent() && request.phase !== 'recovery') {
                        setWithdrawState({ scope: withdrawScope, checking: false });
                        withdrawRequestRef.current = null;
                    }
                }
            },
        });
    };

    const finishWithdrawal = () => {
        setRecoveryScope(null);
        logout();
        navigate('/', { replace: true, state: { reserveRouteMotion: 'from-left' } });
        message.success('탈퇴가 완료됐어요');
    };

    return { handleDeleteAccount, withdrawChecking, recoveryMounted, recoveryOpen: recoveryScope === withdrawScope,
        closeRecovery: () => setRecoveryScope(null), finishWithdrawal };
}
