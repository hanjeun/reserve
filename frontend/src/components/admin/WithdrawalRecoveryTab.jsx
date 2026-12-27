import { useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Flex } from 'antd';
import { AdminTableSkeleton, DataState, FilterToolbar, PagedDataTable } from '../common';
import FilteredTableSkeleton from '../common/FilteredTableSkeleton';
import UnderlinedTextButton from '../common/UnderlinedTextButton';
import { PageDescription } from '../common/PageTypography';
import useMessage from '../../hooks/useMessage';
import useAuthStore from '../../store/useAuthStore';
import { currentSession, isCurrentSession } from '../../api/sessionScope';
import recovery, { WITHDRAWAL_RECOVERY_POLICY_KEY } from '../../services/withdrawalRecoveryService';

const STATUS_OPTIONS = [
    { value: 'PENDING', label: '검토 대기' },
    { value: 'APPROVED', label: '승인됨' },
    { value: 'REJECTED', label: '반려됨' },
];
const PAGE_SIZE = 20;
const dateTime = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Seoul' });

export default function WithdrawalRecoveryTab() {
    const active = new URLSearchParams(useLocation().search).get('tab') === 'withdrawal-recovery';
    const memberId = useAuthStore(state => state.user?.id);
    const revision = useAuthStore(state => state.sessionRevision);
    const { confirm, message } = useMessage();
    const [status, setStatus] = useState('PENDING');
    const [page, setPage] = useState(0);
    const policy = useQuery({
        queryKey: WITHDRAWAL_RECOVERY_POLICY_KEY, queryFn: ({ signal }) => recovery.policy(signal),
        enabled: active, staleTime: 60_000, retry: false,
    });
    const queue = useQuery({
        queryKey: ['admin-withdrawal-recovery', memberId, revision, status, page],
        queryFn: ({ signal }) => recovery.adminQueue(memberId, status, page, signal),
        enabled: active && policy.data?.enabled === true && memberId != null, gcTime: 0, retry: false,
    });
    const review = (row, approve) => {
        const session = currentSession();
        confirm({
            title: approve ? '자료 복구 승인' : '자료 복구 반려',
            content: approve ? '신청한 새 계정에만 복구 자료를 열어줘요. 가게를 공개하려면 기존 등록 절차를 거쳐야 해요.'
                : '반려를 확정하면 이 신청의 복구 자료를 파기해요.',
            okText: approve ? '승인하기' : '반려하기',
            cancelText: '취소',
            okButtonProps: { danger: !approve },
            onOk: async () => {
                if (!isCurrentSession(session.epoch)) return;
                try {
                    await recovery.review(memberId, row.request.id, approve ? 'APPROVE' : 'REJECT', session.signal);
                } catch (failure) {
                    if (isCurrentSession(session.epoch)) message.error(failure.message || '복구 신청을 처리하지 못했어요.');
                    return;
                }
                if (!isCurrentSession(session.epoch)) return;
                const refreshed = await queue.refetch();
                if (page > 0 && refreshed.data?.items.length === 0) setPage(page - 1);
                message.success(approve ? '복구 신청을 승인했어요.' : '복구 신청을 반려했어요.');
            },
        });
    };
    if (policy.isError) return <DataState state="error" subject="복구 정책" error={policy.error} onRetry={policy.refetch} />;
    if (policy.isPending) return <FilteredTableSkeleton />;
    if (!policy.data?.enabled) return <PageDescription>현재 탈퇴 자료 복구가 비활성화되어 있어요.</PageDescription>;

    const columns = [
        { title: '신청 계정', key: 'applicant', render: (_, row) => `회원 #${row.applicantId}` },
        { title: '신청 시각', key: 'date', render: (_, row) => dateTime.format(new Date(row.request.requestedAt)) },
        { title: '자료 만료', key: 'expires', render: (_, row) => dateTime.format(new Date(row.request.expiresAt)) },
        { title: '가게 설정', dataIndex: 'storeSetups', render: count => `${count}개` },
        status === 'PENDING' ? {
            title: '검토', key: 'review', render: (_, row) => <Flex gap={12} wrap>
                <UnderlinedTextButton onClick={() => review(row, true)}>승인</UnderlinedTextButton>
                <UnderlinedTextButton onClick={() => review(row, false)}>반려</UnderlinedTextButton>
            </Flex>,
        } : { title: '처리 관리자', dataIndex: 'reviewerId', render: id => id == null ? '–' : `관리자 #${id}` },
    ];
    const rows = queue.data?.items ?? [];
    return <>
        <FilterToolbar filterLabel="복구 신청 필터" onReload={queue.refetch} loading={queue.isFetching} initialLoading={queue.isPending}
            selects={[{ key: 'status', value: status, ariaLabel: '복구 신청 상태', options: STATUS_OPTIONS,
                onChange: value => { setStatus(value); setPage(0); } }]} />
        {queue.isError ? <DataState state="error" subject="복구 신청" error={queue.error} onRetry={queue.refetch} /> :
            <PagedDataTable motionKey={status} columns={columns} dataSource={rows} rowKey={row => row.request.id}
                locale={{ emptyText: '표시할 복구 신청이 없어요.' }}
                placeholder={queue.isPending ? <AdminTableSkeleton /> : null}
                pagination={{ current: page + 1, pageSize: PAGE_SIZE, total: page * PAGE_SIZE + rows.length + (queue.data?.hasNext ? 1 : 0),
                    onChange: next => setPage(next - 1) }} />}
    </>;
}
