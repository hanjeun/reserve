import React, { useLayoutEffect, useRef } from 'react';
import { Typography, Tag } from 'antd';
import { useQuery, useMutation, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import { UndoOutlined } from '../common/icons';
import { Button, FilterToolbar, AdminTableSkeleton, DataState, PagedDataTable } from '../common';
import { useMessage, useQueryParamsState } from '../../hooks';
import { adminKeys, reviewKeys } from '../../hooks/queryKeys';
import { invalidateAdminData, invalidateReservationData, invalidateStoreData } from '../../hooks/invalidateAfterWrite';
import api from '../../api/axios';
import { assertCurrentSession, currentSession, isCurrentSession } from '../../api/sessionScope';
import { API_ENDPOINTS } from '../../constants';
import { colors, fontSize, radius } from '../../styles/tokens';
import { ENTITY_LABELS, ENTITY_TYPE_OPTIONS } from './adminConstants';

const { Text } = Typography;

const SnapshotChips = ({ value }) => {
    if (!value) return <Text type="secondary" style={{ fontSize: fontSize.sm }}>-</Text>;
    let obj = null;
    try { obj = JSON.parse(value); } catch { /* JSON이 아닌 스냅샷은 원문으로 표시한다. */ }
    if (!obj) return <Text style={{ fontSize: fontSize.sm, color: colors.text.secondary }}>{value}</Text>;
    return (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
            {Object.entries(obj).map(([k, v]) => (
                <span key={k} style={{
                    display: 'inline-flex', alignItems: 'center', gap: 3,
                    background: colors.gray[50],
                    border: `1px solid ${colors.border.light}`,
                    borderRadius: 6, padding: '2px 8px',
                    fontSize: fontSize.xs, whiteSpace: 'nowrap',
                }}>
                    <span style={{ color: colors.text.tertiary }}>{k}</span>
                    <span style={{ color: colors.text.primary, fontWeight: 500 }}>{v}</span>
                </span>
            ))}
        </div>
    );
};

/*
 * 필터·페이지별 서버 조회를 사용하고 최초·쿼리 변경에는 골격, 수동 갱신에는 기존 행을 유지한다.
 */
// 스켈레톤이 실제 테이블과 1:1로 대응하도록 컬럼 정의와 같은 값을 유지
// (고정 헤더도 AdminTableSkeletonTable에서 같은 글자 크기의 뼈대로 표시한다)
// '핵심 정보'는 실제 columns에서 width를 안 준 유동 컬럼이라 null — 남는 공간을 혼자 흡수한다.
const SKELETON_HEADERS = ['유형', 'ID', '핵심 정보', '삭제한 관리자', '삭제일', '잔여', '처리'];
const SKELETON_COLS    = [80, 55, null, 190, 100, 60, 90];
const PAGE_SIZE = 20;
const QUERY_DEFAULTS = { type: '', page: '1' };

const skeletonRowCount = (total, pageIdx1, pageSize) => {
    if (!total) return Math.min(6, pageSize);
    const remaining = total - (pageIdx1 - 1) * pageSize;
    return Math.max(1, Math.min(pageSize, remaining));
};

const TrashTab = () => {
    const { message, confirm } = useMessage();
    const queryClient = useQueryClient();
    const confirmation = useRef(null);
    const session = currentSession().epoch;
    useLayoutEffect(() => () => { confirmation.current = null; }, []);
    const [{ type: typeFilter, page: pageStr }, setQuery] = useQueryParamsState(QUERY_DEFAULTS);
    const page = Number(pageStr) || 1;
    const setPage = (p) => setQuery({ page: String(p) });

    const { data, isLoading: loading, isFetching, isPlaceholderData, error: itemsError, refetch } = useQuery({
        queryKey: [...adminKeys.trash(), typeFilter, page],
        queryFn: async ({ signal }) => {
            const params = { page: page - 1, size: PAGE_SIZE };
            if (typeFilter) params.type = typeFilter;
            const result = await api.get(API_ENDPOINTS.TRASH.LIST, { params, signal });
            return {
                items: result?.content ?? [],
                totalElements: result?.page?.totalElements ?? result?.totalElements ?? 0,
            };
        },
        placeholderData: keepPreviousData,
    });
    const items = data?.items ?? [];
    const totalElements = data?.totalElements ?? 0;

    const invalidateTrash = entityType => Promise.all([
        invalidateAdminData(queryClient),
        invalidateStoreData(queryClient),
        invalidateReservationData(queryClient),
        entityType === 'REVIEW' && queryClient.invalidateQueries({ queryKey: reviewKeys.all() }),
    ]);

    const restoreMutation = useMutation({
        mutationFn: ({ entityType, entityId, session }) => {
            assertCurrentSession(session);
            return api.post(API_ENDPOINTS.TRASH.RESTORE(entityType, entityId));
        },
        onSuccess: (_, { entityType, session }) => {
            if (!isCurrentSession(session)) return;
            message.success('복구됐어요.');
            return invalidateTrash(entityType);
        },
        onError: (error, { session }) => {
            if (isCurrentSession(session) && !error?.isStaleSession && !error?.isSessionExpired) message.error('복구에 실패했어요.');
        },
    });

    const handleRestore = ({ entityType, entityId }) => {
        if (confirmation.current || restoreMutation.isPending || !isCurrentSession(session)) return;
        const request = { pending: null };
        confirmation.current = request;
        const close = () => { if (confirmation.current === request) confirmation.current = null; };
        confirm({
            title: '복구',
            content: '이 항목을 복구할까요?',
            okText: '복구', cancelText: '취소', centered: true,
            onCancel: close,
            afterClose: close,
            onOk: () => {
                if (confirmation.current !== request || !isCurrentSession(session)) return;
                // 같은 확인 창의 중복 클릭은 처리 중인 요청을 기다리고, 실패한 경우에만 재시도해요.
                request.pending ??= restoreMutation.mutateAsync({ entityType, entityId, session })
                    .then(close, error => { request.pending = null; throw error; });
                return request.pending;
            },
        });
    };

    // 필터로 결과가 줄면 존재하지 않는 페이지를 가리킬 수 있어 1로 복귀
    const handleTypeFilterChange = (v) => setQuery({ type: v, page: '1' });

    const daysLeft = (expiresAt) => {
        if (!expiresAt) return '-';
        const diff = Math.ceil((new Date(expiresAt) - Date.now()) / 86400000);
        return diff > 0 ? `${diff}일` : '만료됨';
    };

    const isActingOn = record => restoreMutation.isPending
        && restoreMutation.variables?.entityType === record.entityType
        && restoreMutation.variables?.entityId === record.entityId;

    const columns = [
        { title: '유형', dataIndex: 'entityType', key: 'entityType', width: 80,
            render: (v) => { const cfg = ENTITY_LABELS[v] || { label: v, color: 'default' }; return <Tag color={cfg.color}>{cfg.label}</Tag>; } },
        { title: 'ID', dataIndex: 'entityId', key: 'entityId', width: 55,
            render: (v) => <Text style={{ fontSize: fontSize.sm, color: colors.text.tertiary }}>{v}</Text> },
        { title: '핵심 정보', dataIndex: 'snapshot', key: 'snapshot',
            render: (v) => <SnapshotChips value={v} /> },
        { title: '삭제한 관리자', dataIndex: 'actorEmail', key: 'actorEmail', width: 190,
            render: (v) => <Text style={{ fontSize: fontSize.sm }}>{v || '-'}</Text> },
        { title: '삭제일', dataIndex: 'createdAt', key: 'createdAt', width: 100,
            render: (v) => <Text style={{ fontSize: fontSize.sm }}>{v?.substring(0, 10) || '-'}</Text> },
        { title: '잔여', dataIndex: 'expiresAt', key: 'expiresAt', width: 60,
            render: (v) => <Text style={{ fontSize: fontSize.sm, color: colors.text.tertiary }}>{daysLeft(v)}</Text> },
        { title: '처리', key: 'actions', width: 90,
            render: (_, r) => (
                <div style={{ display: 'inline-flex', gap: 8, whiteSpace: 'nowrap' }}>
                    <Button variant="ghost-sm-primary" icon={<UndoOutlined />} loading={isActingOn(r)}
                        disabled={restoreMutation.isPending && !isActingOn(r)} onClick={() => handleRestore(r)}>
                        복구
                    </Button>
                </div>
            ),
        },
    ];

    // 휴지통 목록 영역 — 오류 / 스켈레톤 / 표 중 하나.
    let trashContent;
    if (itemsError) {
        trashContent = (
            <DataState state="error" subject="휴지통 목록" error={itemsError}
                onRetry={refetch} retrying={isFetching} />
        );
    } else {
        trashContent = (
            <PagedDataTable
                motionKey={typeFilter}
                placeholder={(loading || isPlaceholderData) && <AdminTableSkeleton
                    rows={skeletonRowCount(totalElements, page, PAGE_SIZE)}
                    cols={SKELETON_COLS} headers={SKELETON_HEADERS} actionBtns={1} />}
                columns={columns}
                dataSource={items}
                rowKey="id"
                pagination={{ current: page, pageSize: PAGE_SIZE, total: totalElements, onChange: setPage }}
                locale={{ emptyText: '휴지통에 항목이 없어요.' }}
            />
        );
    }

    return (
        <div>
            <FilterToolbar
                filterLabel="휴지통 필터"
                selects={[{
                    key: 'type',
                    ariaLabel: '삭제 항목 유형',
                    value: typeFilter,
                    onChange: handleTypeFilterChange,
                    options: ENTITY_TYPE_OPTIONS,
                }]}
                count={totalElements}
                onReload={refetch}
                loading={loading || isFetching}
                initialLoading={loading}
            />

            <div style={{
                background: colors.gray[50],
                border: `1px solid ${colors.border.light}`,
                borderRadius: radius.md,
                padding: '10px 16px',
                marginBottom: 16,
                fontSize: fontSize.sm,
                color: colors.text.tertiary,
            }}>
                소프트 삭제된 항목은 30일 후 자동으로 영구 삭제돼요. 복구가 필요한 항목은 기간 내에 복구하세요.
            </div>

            {trashContent}
        </div>
    );
};

export default TrashTab;
