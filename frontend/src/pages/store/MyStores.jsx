import { PageTitle } from '../../components/common/PageTypography';
import WorkspaceLayout from '../../components/layout/WorkspaceLayout';
import WorkspacePanels from '../../components/layout/WorkspacePanels';
import useWorkspaceNavigate from '../../hooks/useWorkspaceNavigate';
import { PERSONAL_SPACE_GROUPS, personalSpaceTab } from '../../constants/workspaces';
import { spaceSort } from '../../components/store/spaceColumns';
import SpaceReservationsSkeleton from '../../components/store/SpaceReservationsSkeleton';
import React, { useState, useCallback } from 'react';
import { Typography, Modal, Flex } from 'antd';
import { EditOutlined, DeleteOutlined, ExclamationCircleFilled, PlusOutlined } from '../../components/common/icons';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { PageContainer, Button, Card, DataState, ModalLoading, Tooltip } from '../../components/common';
import { AnimatedListingContent } from '../../components/common/AnimatedContent';
import { useMyStores } from '../../hooks';
import useAuthStore from '../../store/useAuthStore';
import useDocumentTitle from '../../hooks/useDocumentTitle';
import useViewModeParam from '../../hooks/useViewModeParam';
import { useListSearchParams } from '../../hooks/useListQueryNormalization';
import useListRefreshAnchor from '../../hooks/useListRefreshAnchor';
import useListSelectionMotion from '../../hooks/useListSelectionMotion';
import { isBlockingListReadError, queryErrorStatus } from '../../hooks/liveUpdateQueries';
import { colors, radius, fontSize } from '../../styles/tokens';
import storeService from '../../services/storeService';
import { canCloseStore } from '../../utils/lifecycleReadiness';
import StoreListingToolbar from '../../components/store/StoreListingToolbar';
import OwnedStoresSkeleton from '../../components/store/OwnedStoresSkeleton';
import StoreCard from '../../components/store/StoreCard';
import StoreListRow from '../../components/store/StoreListRow';
import { OWNER_STORE_SORT_OPTIONS } from '../../constants';
import { filterAndSortOwnedStores } from './ownedStoreFilters';
import { readQuerySelection, writeQuerySelection } from '../../utils/querySelection';
import { feedPage } from '../../utils/feed';
import { draftPath } from '../drafts/draftWorkspace';

const SpaceReservations = React.lazy(() => import('./SpaceReservations'));
const { Text } = Typography;
const OWNER_SORT_OPTIONS = OWNER_STORE_SORT_OPTIONS;

const managedActions = (store, onEdit, onDelete, inRow = false) => [
    <Tooltip key="edit" title={`${store.name} 수정`}><button type="button" aria-label={`${store.name} 수정`}
        onClick={event => { event.stopPropagation(); onEdit(store); }}
        className={'reserve-card-action' + (inRow ? ' reserve-mystore-list-action' : '')} style={styles.cardAction}>
        <EditOutlined style={{ fontSize: '18px' }} />
    </button></Tooltip>,
    <Tooltip key="delete" title={`${store.name} 삭제`}><button type="button" aria-label={`${store.name} 삭제`}
        onClick={event => onDelete(event, store)}
        className={'reserve-card-action' + (inRow ? ' reserve-mystore-list-action' : '')} style={styles.cardAction}>
        <DeleteOutlined style={{ fontSize: '18px', color: colors.error.main }} />
    </button></Tooltip>,
];

// 영업 종료 확인 모달
export const DeleteStoreModal = ({ open, storeId, storeName, onConfirm, onCancel }) => {
    const [loadingReadiness, setLoadingReadiness] = useState(Boolean(open && storeId));
    const [readiness, setReadiness] = useState(null);
    const [readinessError, setReadinessError] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const [observedTarget, setObservedTarget] = useState({ open, storeId });
    if (observedTarget.open !== open || observedTarget.storeId !== storeId) {
        setObservedTarget({ open, storeId });
        setLoadingReadiness(Boolean(open && storeId));
        setReadiness(null);
        setReadinessError(false);
    }

    // 모달 열릴 때마다 예약·광고·환불·대사·웹훅을 한 번에 확인
    React.useEffect(() => {
        if (!open || !storeId) return;
        let active = true;
        storeService.getClosureReadiness(storeId)
            .then(value => {
                if (!active) return;
                setReadiness(value);
                setReadinessError(typeof value?.canClose !== 'boolean');
            })
            .catch(() => { if (active) setReadinessError(true); })
            .finally(() => { if (active) setLoadingReadiness(false); });
        return () => { active = false; };
    }, [open, storeId]);

    const handleOk = async () => {
        if (!canDelete || submitting) return;
        setSubmitting(true);
        try {
            await onConfirm();
        } finally {
            setSubmitting(false);
        }
    };

    // 합계는 설명용이며 허가 판정에는 쓰지 않는다. 누락된 서버 필드를 0건 허가로 해석하지 않는다.
    const blockerCount = readiness
        ? (readiness.unresolvedReservations ?? 0)
            + (readiness.activeAdvertisements ?? 0)
            + (readiness.unresolvedRefunds ?? 0)
            + (readiness.openPaymentIssues ?? 0)
            + (readiness.unfinishedWebhooks ?? 0)
        : 0;
    const canClose = canCloseStore(readiness);
    const readinessUnavailable = readinessError || (readiness && typeof readiness.canClose !== 'boolean');
    const canDelete = !loadingReadiness && !readinessUnavailable && canClose;

    let readinessContent = null;
    if (loadingReadiness) {
        readinessContent = (
            <ModalLoading text="예약·결제 상태 확인 중..." minHeight="120px" />
        );
    } else if (readinessUnavailable) {
        readinessContent = (
            <div style={{ marginTop: 16, background: colors.error.light, borderRadius: radius.md, padding: '12px 14px' }}>
                <Text strong style={{ fontSize: fontSize.sm, color: colors.error.main, display: 'block', marginBottom: 2 }}>
                    영업 종료 준비 상태를 확인하지 못했어요
                </Text>
                <Text style={{ fontSize: fontSize.xs, color: colors.text.tertiary }}>
                    잠시 후 다시 시도해주세요. 확인 전에는 영업을 종료할 수 없어요.
                </Text>
            </div>
        );
    } else if (readiness) {
        readinessContent = (
            <div style={{ marginTop: 16 }}>
                {canClose && (
                    <div style={{ background: colors.success.light, borderRadius: radius.md, padding: '12px 14px' }}>
                        <Text strong style={{ fontSize: fontSize.sm, color: colors.text.primary, display: 'block', marginBottom: 2 }}>
                            미결 운영 항목이 없어요
                        </Text>
                        <Text style={{ fontSize: fontSize.xs, color: colors.text.tertiary }}>거래 원장을 보존한 채 공개 영업을 종료할 수 있어요.</Text>
                    </div>
                )}

                {!canClose && (
                    <div style={{ background: colors.warning.light, borderRadius: radius.md, padding: '12px 14px' }}>
                        <Text strong style={{ fontSize: fontSize.sm, color: colors.text.primary, display: 'block', marginBottom: 2 }}>
                            먼저 처리해야 할 항목이 {blockerCount}건 있어요
                        </Text>
                        <Text style={{ fontSize: fontSize.xs, color: colors.text.tertiary }}>
                            예약 {readiness.unresolvedReservations} · 광고 {readiness.activeAdvertisements} · 환불 {readiness.unresolvedRefunds} · 결제 확인 {readiness.openPaymentIssues} · 웹훅 {readiness.unfinishedWebhooks}
                        </Text>
                    </div>
                )}
            </div>
        );
    }

    return (
        <Modal
            title={
                <Flex align="center" gap={8}>
                    <ExclamationCircleFilled style={{ color: colors.warning.main, fontSize: 18 }} />
                    <span>가게 영업 종료</span>
                </Flex>
            }
            open={open}
            onOk={handleOk}
            onCancel={onCancel}
            /*
             * 영업 종료 확인은 명시적 버튼으로만 닫는다.
             */
            mask={{ closable: false }}
            okText="영업 종료"
            cancelText="취소"
            okButtonProps={{
                danger: true,
                disabled: !canDelete,
                loading: submitting,
            }}
            centered
            width={440}
        >
            <div style={{ padding: '4px 0 8px' }}>
                {/* 가게명 */}
                <Text style={{ fontSize: fontSize.md, color: colors.text.primary }}>
                    <Text strong>"{storeName}"</Text>의 영업을 종료하려고 해요.
                </Text>

                {/* 예약 수 로딩 */}
                {readinessContent}

                {/* 공통 경고 */}
                <div style={{
                    marginTop: 16,
                    padding: '10px 14px',
                    background: colors.gray[50],
                    borderRadius: radius.md,
                    border: `1px solid ${colors.border.default}`,
                }}>
                    <Text type="secondary" style={{ fontSize: fontSize.sm }}>
                        영업 종료 후 가게는 공개 목록에서 사라지고 이미지는 삭제 대기열로 이동해요. 예약·결제·환불·리뷰 기록은 대사와 분쟁 대응을 위해 비공개로 보존해요.
                    </Text>
                </div>
            </div>
        </Modal>
    );
};

const resolveOwnerSort = (params) => (OWNER_SORT_OPTIONS.some(option => option.value === params.get('sort'))
    ? params.get('sort') : 'recent');

// 같은 위계의 선택은 기본값도 URL에 표시한다. 빈 분야 값은 전체 분야다.
const withToolbarParam = (current, key, value) => {
    const next = new URLSearchParams(current);
    if (value != null) next.set(key, String(writeQuerySelection(key, value)));
    else next.delete(key);
    return next;
};

// 가게 목록 본문 — 목록형 / 카드형 / 빈 안내 중 하나.
const OwnedStoresBody = ({ personal, stores, visibleStores, view, onEdit, onDelete, onRegister, onResetFilters, listRef }) => {
    const actions = (store, row = false) => personal && !store.personalRegistration
        ? undefined : managedActions(store, onEdit, onDelete, row);
    if (visibleStores.length > 0 && view === 'list') {
        return (
            <>
                <div ref={listRef} className="reserve-store-list-rows reserve-mystore-list-rows">
                    {visibleStores.map(store => (
                        <StoreListRow key={store.id} store={store} className="reserve-mystore-list-row"
                            actions={actions(store, true)} />
                    ))}
                </div>
                {!personal && <button type="button" className="reserve-mystore-add-row" onClick={onRegister}>
                    <PlusOutlined aria-hidden="true" /> 새 가게 등록하기
                </button>}
            </>
        );
    }
    if (visibleStores.length > 0) {
        return (
            <div ref={listRef} className="rsv-mystore-grid">
                {/* 가게 전체보기와 같은 StoreCard 를 재사용한다. 관리 화면이라 하트 대신 수정·삭제 줄을 붙인다. */}
                {visibleStores.map(store => (
                    <div key={store.id}>
                        <StoreCard store={store} showFavorite={false}
                            actions={actions(store)} />
                    </div>
                ))}
                {!personal && <div>
                    <Card.Add onClick={onRegister} minHeight="350px">
                        새 가게 등록하기
                    </Card.Add>
                </div>}
            </div>
        );
    }
    return (
        <DataState state="empty" kind="store"
            title={stores.length > 0 ? '조건에 맞는 내 가게가 없어요.' : personal ? '등록한 공간이 없어요.' : '등록된 가게가 없어요.'}
            action={stores.length > 0
                ? <Button variant="secondary" size="sm" onClick={onResetFilters}>필터 초기화</Button>
                : <Button variant="primary" size="sm" icon={<PlusOutlined aria-hidden="true" />} onClick={onRegister}>{personal ? '무료 공간 등록' : '새 가게 등록하기'}</Button>} />
    );
};

const OwnedStores = () => {
    const navigate = useNavigate();
    const [urlSearchParams, setUrlSearchParams] = useListSearchParams();
    const { stores, loading, refetching = false, error, refetch, deleteStore, hasData = stores.length > 0 || !loading && !error } = useMyStores();
    const user = useAuthStore(state => state.user);
    const personal = user?.role === 'USER';
    const activeKey = personalSpaceTab(urlSearchParams);
    const navigateWorkspace = useWorkspaceNavigate();
    const [deleteModalOpen, setDeleteModalOpen] = useState(false);
    const [targetStore, setTargetStore] = useState(null); // { id, name }
    const [retrying, setRetrying] = useState(false);
    const [view, setView] = useViewModeParam(urlSearchParams, 'cards');
    const domain = readQuerySelection('domain', urlSearchParams.get('domain')) || '';
    const sort = resolveOwnerSort(urlSearchParams);
    const visibleStores = filterAndSortOwnedStores(stores, { domain, sort });
    const listRef = React.useRef(null);
    const accessDenied = [401, 403].includes(queryErrorStatus(error));
    const blockingError = isBlockingListReadError(error, stores);
    useListRefreshAnchor(listRef, JSON.stringify([view, domain, sort]), refetching || retrying, hasData ? stores : null);
    useListSelectionMotion(listRef, {
        selection: JSON.stringify([domain, sort]), view, ids: visibleStores.map(store => store.id),
        ready: !loading && !blockingError,
    });
    if (accessDenied && (deleteModalOpen || targetStore !== null)) {
        setDeleteModalOpen(false); setTargetStore(null);
    }

    const setToolbarParam = (key, value) => setUrlSearchParams(current => withToolbarParam(current, key, value));
    const resetOwnedFilters = () => setUrlSearchParams(current => {
        const next = new URLSearchParams(current);
        next.delete('region'); // 지역 필터가 포함된 진입 URL은 초기화할 때 함께 정리한다.
        next.delete('domain');
        next.delete('sort');
        return next;
    });

    const handleRetry = async () => {
        setRetrying(true);
        try { await refetch(); }
        catch { /* 조회 오류는 목록의 오류 상태에 표시한다. */ }
        finally { setRetrying(false); }
    };

    const handleDeleteClick = useCallback((e, store) => {
        e.stopPropagation();
        setTargetStore({ id: store.id, name: store.name });
        setDeleteModalOpen(true);
    }, []);

    const handleDeleteConfirm = useCallback(async () => {
        if (!targetStore) return;
        try {
            await deleteStore(targetStore.id);
            setDeleteModalOpen(false);
            setTargetStore(null);
        } catch {
            // 에러 메시지는 useMyStores onError에서 자동 표시
        }
    }, [deleteStore, targetStore]);

    const handleDeleteCancel = useCallback(() => {
        setDeleteModalOpen(false);
        setTargetStore(null);
    }, []);

    const handleEdit = store => navigate(`/store/${store.id}/edit`);

    let storesContent;
    if (loading) {
        storesContent = <OwnedStoresSkeleton view={view} personal={personal} />;
    } else if (blockingError) {
        storesContent = (
            // 처음부터 못 불러오면 목록 자리에 띄운다 — 제목·툴바 옆이 아니라 결과가 나올 자리.
            <DataState state="error" kind="store" subject="가게 목록" error={error}
                onRetry={handleRetry} retrying={retrying || refetching} />
        );
    } else {
        storesContent = (
            <OwnedStoresBody personal={personal} stores={stores} visibleStores={visibleStores} view={view}
                listRef={listRef}
                onEdit={handleEdit} onDelete={handleDeleteClick}
                onRegister={() => navigate('/store/register')} onResetFilters={resetOwnedFilters} />
        );
    }

    const busy = loading || refetching || retrying;
    const listing = (
        <>
            <StoreListingToolbar
                view={view}
                onViewChange={setView}
                count={loading ? 0 : hasData && !blockingError ? visibleStores.length : undefined}
                domain={domain}
                onDomainChange={nextDomain => setToolbarParam('domain', nextDomain)}
                sort={sort}
                onSortChange={nextSort => setToolbarParam('sort', nextSort)}
                sortOptions={OWNER_SORT_OPTIONS}
                disabled={loading}
                initialLoading={loading}
                sortDisabled={loading}
                countLabel={personal && stores.every(store => store.personalRegistration) ? '공간' : '가게'}
                label={personal ? '내 공간 목록 필터' : '내 가게 목록 필터'}
            />

            <AnimatedListingContent motionKey={view} ready={!loading} notice={!loading && error && !blockingError && (
                <DataState state="error" kind="store" subject="가게 목록" error={error}
                    title="최신 가게 정보를 확인하지 못해 이전 목록을 보여드리고 있어요."
                    onRetry={handleRetry} retrying={retrying || refetching} compact />
            )}>{storesContent}</AnimatedListingContent>

            {/* 삭제 모달 */}
            {!accessDenied && <DeleteStoreModal
                open={deleteModalOpen}
                storeId={targetStore?.id}
                storeName={targetStore?.name}
                onConfirm={handleDeleteConfirm}
                onCancel={handleDeleteCancel}
            />}
        </>
    );
    if (!personal) return <BusinessStoresLayout loading={loading} busy={busy}>{listing}</BusinessStoresLayout>;

    const hrefFor = key => {
        const next = new URLSearchParams(urlSearchParams);
        next.set('tab', key);
        return '/my-stores?' + next;
    };
    const space = stores.find(store => store.personalRegistration && user.id != null && store.ownerId === user.id);
    let reservations;
    if (loading) {
        reservations = <SpaceReservationsSkeleton sort={spaceSort(urlSearchParams)} />;
    } else if (blockingError || accessDenied) {
        reservations = storesContent;
    } else if (space) {
        reservations = <React.Suspense fallback={<SpaceReservationsSkeleton sort={spaceSort(urlSearchParams)} />}>
            <SpaceReservations store={space} />
        </React.Suspense>;
    } else {
        reservations = stores.length === 0 ? storesContent : <DataState state="empty" kind="store"
            title="예약을 받을 무료 공간이 없어요."
            action={<Button size="sm" onClick={() => navigateWorkspace(hrefFor('spaces'))}>공간 관리</Button>} />;
    }

    return <WorkspaceLayout title="내 공간" groups={PERSONAL_SPACE_GROUPS} activeKey={activeKey}
        hrefFor={hrefFor} onSelect={key => navigateWorkspace(hrefFor(key))}>
        <WorkspacePanels activeKey={activeKey} items={[
            { key: 'spaces', label: '공간 관리', children: <div className="reserve-mystore-page" aria-busy={busy}>{listing}</div> },
            { key: 'reservations', label: '예약 현황', children: reservations },
        ]} />
    </WorkspaceLayout>;
};

function BusinessStoresLayout({ loading, busy, children }) {
    useDocumentTitle('내 가게');
    return <PageContainer size="xl" paddingTop="40px" className="reserve-mystore-page" aria-busy={busy}>
        <div className="reserve-listing-heading">
            <PageTitle loading={loading}>내 가게 관리</PageTitle>
        </div>
        {children}
    </PageContainer>;
}

const styles = {
    // 아이콘 밖에서도 누를 수 있도록 AntD actions의 li 전체를 클릭 영역으로 사용한다.
    cardAction: {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: '100%',
        padding: '4px 0',
        cursor: 'pointer',

        // 버튼 기본 외형을 지워 기존 카드 액션 모양을 유지한다.
        background: 'none',
        border: 'none',
        color: 'inherit',
        font: 'inherit',
    },
};

export default function MyStores() {
    const [searchParams] = useSearchParams();
    if (searchParams.get('view') === 'drafts') return <Navigate to={draftPath('stores', feedPage(searchParams.get('page')))} replace />;
    return <OwnedStores />;
}
