import React, { lazy, Suspense, useEffect } from 'react';
import { isBlockingListReadError } from '../../hooks/liveUpdateQueries';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import Pagination from '../../components/common/Pagination';
import { ReservationCardSkeleton, ReservationSummaryCardSkeleton, DataState, FilterToolbar } from '../../components/common';
import FilteredTableSkeleton from '../../components/common/FilteredTableSkeleton';
import BusinessAiSupportSkeleton from '../../components/business/BusinessAiSupportSkeleton';
import { AnimatedListingContent } from '../../components/common/AnimatedContent';
import WorkspaceLayout from '../../components/layout/WorkspaceLayout';
import WorkspacePanels from '../../components/layout/WorkspacePanels';
import useWorkspaceNavigate from '../../hooks/useWorkspaceNavigate';
import { BUSINESS_WORKSPACE_GROUPS, resolveBusinessTab } from '../../constants/workspaces';
import ReservationCard from '../../components/reservation/ReservationCard';
import NotificationReservationDetail from '../../components/reservation/NotificationReservationDetail';
import ReservationListingToolbar from '../../components/reservation/ReservationListingToolbar';
import NoShowTabSkeleton from '../../components/reservation/NoShowTabSkeleton';
import QrScannerSheet from '../../components/reservation/QrScannerSheet';
import AdManageTab from '../../components/advertisement/AdManageTab';
import TestSettlementTab from '../../components/business/TestSettlementTab';
import StatisticsTab from '../../components/business/StatisticsTab';
import ChatIntroTab from '../../components/business/ChatIntroTab';
import StoreNewsSkeleton from '../../components/store-news/StoreNewsSkeleton';
import useManageReservations from '../../hooks/useManageReservations';
import { useMyStores, useQueryParamsState } from '../../hooks';
import useMessage from '../../hooks/useMessage';
import { handleApiError } from '../../utils/errorHandler';
import useViewModeParam from '../../hooks/useViewModeParam';
import useListRefreshAnchor from '../../hooks/useListRefreshAnchor';
import useListSelectionMotion from '../../hooks/useListSelectionMotion';
import useInitialLoading from '../../hooks/useInitialLoading';
import { resolveViewMode } from '../../utils/viewMode';
import { WaitingTabSkeleton } from '../../components/waiting/WaitingSkeleton';
import { useWindowWidth } from '../../hooks/useWindowWidth';
import { RESERVATION_STATUS_FILTER_OPTIONS, RESERVATION_SORT_OPTIONS } from '../../constants';
import { DEFAULT_PAGE_SIZE, MOBILE_PAGINATION_BREAKPOINT } from '../../constants/pagination';
import reservationService from '../../services/reservationService';
import { colors } from '../../styles/tokens';
import businessTabSearch, { BUSINESS_TAB_QUERY_KEYS } from './businessTabQuery';
import useTabQueryMemory from '../../hooks/useTabQueryMemory';

const WaitingTab = lazy(() => import('../../components/business/WaitingTab'));
const BusinessAiSupportTab = lazy(() => import('../../components/business/BusinessAiSupportTab'));
const StoreNewsTab = lazy(() => import('../../components/business/StoreNewsTab'));
const NoShowTab = lazy(() => import('../../components/business/NoShowTab'));
const CustomersTab = lazy(() => import('../../components/business/CustomersTab'));

// 상태 필터 목록은 constants/status.js 하나에서만 온다 —
// 같은 상태를 화면마다 다르게 부르지 않기 위해서다('확정' vs '승인됨' vs '예약 확정').
const STATUS_OPTIONS = RESERVATION_STATUS_FILTER_OPTIONS;
const SORT_OPTIONS = RESERVATION_SORT_OPTIONS;
const RESERVATION_QUERY_DEFAULTS = Object.freeze({
    reservationStatus: 'ALL',
    reservationSort: 'recent',
    reservationStore: 'ALL',
    reservationSearch: '',
    reservationPage: '1',
});

const optionValueOr = (options, value, fallback) => (
    options.some(option => option.value === value) ? value : fallback
);

const positivePageOrOne = (value) => {
    const page = Number.parseInt(value, 10);
    return Number.isSafeInteger(page) && page > 0 ? page : 1;
};

// useManageReservations 조회 조건 — 'ALL'·빈 검색어는 보내지 않는다
const buildManageQuery = ({ page, keyword, statusFilter, storeFilter, sort }) => ({
    page: page - 1,
    size: DEFAULT_PAGE_SIZE,
    search: keyword.trim() || undefined,
    status: statusFilter === 'ALL' ? undefined : statusFilter,
    storeId: storeFilter === 'ALL' ? undefined : Number(storeFilter),
    sort,
});

// 예약 목록 본문 — 로딩 스켈레톤 / 빈 안내 / 목록 중 하나.
const ReservationListBody = ({ loading, view, reservations, statusFilter, keyword, cardProps, listRef }) => {
    if (loading) {
        return (
            view === 'cards'
                ? <ReservationSummaryCardSkeleton count={5} />
                : <ReservationCardSkeleton count={5} />
        );
    }
    if (reservations.length === 0) {
        return (
            <DataState state="empty" kind="reservation"
                title={statusFilter === 'ALL' && !keyword.trim()
                    ? '예약 내역이 없어요.'
                    : '조건에 맞는 예약이 없어요.'} />
        );
    }
    return (
        <div ref={listRef} className={view === 'cards' ? 'reserve-reservation-card-grid' : undefined} style={view === 'list' ? styles.list : undefined}>
            {reservations.map((res, i) => (
                <React.Fragment key={res.id}>
                    <ReservationCard
                        view={view}
                        reservation={res}
                        {...cardProps}
                    />
                    {view === 'list' && i < reservations.length - 1 && <div style={styles.divider} />}
                </React.Fragment>
            ))}
        </div>
    );
};

// 가게·예약 조회가 함께 실패하면 하나로 안내하고 개별 오류는 해당 목록에만 표시한다.
const renderMainContent = ({ motionKey, resultsLoading, total, error, blockingError, myStoresError, myStoresLoading, busy, retryAll, refetch, retryStores, listBody }) => {
    let content = listBody;
    if (blockingError && myStoresError) {
        content = (
            <DataState state="error" kind="reservation" subject="예약 관리 데이터"
                title="예약 관리 데이터를 불러오지 못했어요." error={error}
                onRetry={retryAll} retrying={busy} />
        );
    } else if (blockingError) {
        content = (
            <DataState state="error" kind="reservation" subject="예약 목록" error={error}
                onRetry={refetch} retrying={busy} />
        );
    }
    return (
        <AnimatedListingContent motionKey={motionKey} ready={!resultsLoading} keepResultsHeight={total > DEFAULT_PAGE_SIZE} notice={!blockingError && <>
            {error && <DataState state="error" kind="reservation" subject="예약 목록" error={error}
                title="최신 예약을 확인하지 못해 이전 목록을 보여드리고 있어요."
                onRetry={myStoresError ? retryAll : refetch} retrying={busy || myStoresLoading} compact />}
            {!error && myStoresError && (
                <DataState state="error" kind="store" subject="가게별 필터용 가게 목록" error={myStoresError}
                    onRetry={retryStores} retrying={myStoresLoading} compact />
            )}
        </>}>{content}</AnimatedListingContent>
    );
};

const ReservationTab = () => {
    const [urlSearchParams] = useSearchParams();
    const [reservationParams, setReservationParams] = useQueryParamsState(RESERVATION_QUERY_DEFAULTS, { privateKeys: ['reservationSearch'] });
    const statusFilter = optionValueOr(STATUS_OPTIONS, reservationParams.reservationStatus, 'ALL');
    const sort = optionValueOr(SORT_OPTIONS, reservationParams.reservationSort, 'recent');
    const [view, setView] = useViewModeParam(urlSearchParams, 'list');
    const keyword = reservationParams.reservationSearch;
    const storeFilter = reservationParams.reservationStore;
    // 광고·통계 탭과 같은 키를 쓰므로, 같은 사업자 패널 안에서 이미 받은 가게 목록은
    // 다시 기다리지 않는다. 예약 데이터와 별개 요청인 점은 아래의 부분 오류 처리로 유지한다.
    const { stores: myStores, loading: myStoresLoading, error: myStoresError, refetch: refetchStores,
        hasData: hasMyStoresData = myStores.length > 0 || !myStoresLoading && !myStoresError } = useMyStores({ businessOnly: true });
    const page = positivePageOrOne(reservationParams.reservationPage);
    const isMobile = useWindowWidth() < MOBILE_PAGINATION_BREAKPOINT;
    const { reservations, total, totalPages, error, loading, refetching, actionLoading, approve, reject, storeCancel, complete, noShow, refetch,
        hasData = reservations.length > 0 || !loading && !error, sorting, resultPage = page, resultSort = sort } = useManageReservations(
        buildManageQuery({ page, keyword, statusFilter, storeFilter, sort }),
    );
    const { message, confirm } = useMessage();
    const initialLoading = useInitialLoading(loading || myStoresLoading);
    const blockingError = isBlockingListReadError(error, reservations);
    const listRef = React.useRef(null);
    const motionKey = JSON.stringify([view, keyword.trim(), statusFilter, storeFilter]);
    useListRefreshAnchor(listRef, JSON.stringify([view, page, keyword, statusFilter, storeFilter, sort]), refetching, hasData ? reservations : null);
    useListSelectionMotion(listRef, {
        selection: resultSort, view: motionKey, ids: reservations.map(item => item.id), ready: !loading && !blockingError,
    });
    const retryStores = () => refetchStores();
    const retryAll = () => {
        void retryStores();
        void refetch();
    };

    // 마지막 행의 삭제·상태 변경으로 현재 페이지가 없어지면 마지막 유효 페이지로 이동한다.
    if (!loading && !refetching && !error && page > Math.max(totalPages, 1)) {
        setReservationParams({ reservationPage: String(Math.max(totalPages, 1)) });
    }

    const changeFilter = (patch) => {
        setReservationParams({ ...patch, reservationPage: '1' });
    };

    const handleRemove = (id) => {
        confirm({
            title: '예약 삭제',
            content: '이 예약을 목록에서 삭제해요. 되돌릴 수 없어요.',
            okText: '삭제', cancelText: '취소',
            okButtonProps: { danger: true }, centered: true,
            onOk: async () => {
                try {
                    await reservationService.removeReservation(id);
                    message.success('목록에서 제거됐어요.');
                    void refetch();
                } catch (error) { handleApiError(error, message, '제거에 실패했어요.'); }
            },
        });
    };

    const resultsLoading = loading;
    const listBody = <ReservationListBody
        {...{ loading: resultsLoading, view, reservations, statusFilter, keyword, listRef }}
        cardProps={{
            actionLoading,
            onApprove: approve,
            onReject: reject,
            onComplete: complete,
            onNoShow: noShow,
            onStoreCancel: storeCancel,
            onRemove: handleRemove,
        }} />;

    const mainContent = renderMainContent({
        motionKey, resultsLoading, total, error, blockingError, myStoresError, myStoresLoading, busy: loading || refetching,
        retryAll, refetch, retryStores, listBody,
    });

    return (
        <>
            <ReservationListingToolbar
                view={view}
                onViewChange={setView}
                store={storeFilter}
                onApply={(_, values) => changeFilter({
                    reservationStore: values.store, reservationStatus: values.status, reservationSort: values.sort,
                })}
                storeOptions={[
                    { value: 'ALL', label: '전체 가게' },
                    ...myStores.map(s => ({ value: String(s.id), label: s.name })),
                ]}
                storeDisabled={myStoresLoading || Boolean(myStoresError) && !hasMyStoresData}
                storeLoading={myStoresLoading}
                status={statusFilter}
                statusOptions={STATUS_OPTIONS}
                sort={sort}
                sortOptions={SORT_OPTIONS}
                sortLoading={sorting}
                count={hasData && !blockingError ? total : undefined}
                disabled={false}
                initialLoading={initialLoading}
                label="사업자 예약 목록 필터"
            />
            <FilterToolbar
                autoRefreshDomain="RESERVATION"
                search={{ value: keyword, onSubmit: value => changeFilter({ reservationSearch: value }), placeholder: '가게명, 예약자로 검색' }}
                onReload={refetch}
                loading={loading || refetching && !sorting}
                initialLoading={initialLoading && loading}
            />

            {/*
             * 가게 필터와 예약은 독립 조회다. 가게 목록 오류만으로 조회된 예약을 가리지 않는다.
             */}
            {mainContent}
            {hasData && !blockingError && total > 0 && (
                <nav aria-label="예약 목록 페이지" className="reserve-listing-pagination">
                    <Pagination
                        current={resultPage}
                        pageSize={DEFAULT_PAGE_SIZE}
                        total={total}
                        onChange={nextPage => setReservationParams({ reservationPage: String(nextPage) })}
                        showSizeChanger={false}
                        showLessItems={isMobile}
                        size={isMobile ? 'small' : 'default'}
                        align="end"
                        disabled={loading || sorting}
                    />
                </nav>
            )}
        </>
    );
};

const BusinessPanel = () => {
    const location = useLocation();
    const navigate = useNavigate();
    const navigateWorkspace = useWorkspaceNavigate();
    const params = new URLSearchParams(location.search);
    const activeTab = resolveBusinessTab(params.get('tab') || location.state?.activeTab);
    const returnTab = resolveBusinessTab(params.get('qrReturn'));
    const contentTab = activeTab === 'qr-checkin' ? (returnTab === 'qr-checkin' ? 'reservations' : returnTab) : activeTab;

    const remembered = useTabQueryMemory(location.pathname, contentTab, location.search, BUSINESS_TAB_QUERY_KEYS);
    const hrefFor = tab => '?' + businessTabSearch(location.search, tab, remembered(tab)) + location.hash;
    useEffect(() => {
        const normalized = businessTabSearch(location.search, activeTab);
        if (normalized !== location.search.replace(/^\?/, '')) navigate({ search: '?' + normalized, hash: location.hash }, { replace: true, state: location.state });
    }, [activeTab, location.search, location.hash, location.state, navigate]);

    const tabItems = [
        { key: 'reservations', label: '예약 관리', children: <ReservationTab /> },
        { key: 'customers', label: '고객 관리', children: <Suspense fallback={<FilteredTableSkeleton search />}><CustomersTab /></Suspense> },
        { key: 'no-show', label: '노쇼 관리', children: <Suspense fallback={<NoShowTabSkeleton params={params} />}><NoShowTab /></Suspense> },
        { key: 'waiting', label: '웨이팅', children: <Suspense fallback={<WaitingTabSkeleton view={resolveViewMode('/business', params, 'list')} />}><WaitingTab /></Suspense> },
        { key: 'news', label: '가게 소식', children: <Suspense fallback={<StoreNewsSkeleton view={params.get('view') === 'cards' ? 'cards' : 'list'} />}><StoreNewsTab /></Suspense> },
        { key: 'ads', label: '광고 관리', children: <AdManageTab /> },
        { key: 'analytics', label: '통계 · 분석', children: <StatisticsTab /> },
        { key: 'settlements', label: 'TEST 가상 정산', children: <TestSettlementTab /> },
        { key: 'chat-intro', label: '채팅 관리', children: <ChatIntroTab /> },
        { key: 'ai-support', label: '가게 AI 답변', children: <Suspense fallback={<BusinessAiSupportSkeleton />}><BusinessAiSupportTab /></Suspense> },
    ];

    return <WorkspaceLayout title="사업자 파트너 패널"
        groups={BUSINESS_WORKSPACE_GROUPS} activeKey={activeTab} hrefFor={hrefFor}
        onSelect={key => navigateWorkspace(hrefFor(key), key === 'qr-checkin'
            ? { state: { workspaceQrOriginIndex: window.history.state?.idx } } : undefined)}>
        <WorkspacePanels activeKey={contentTab} items={tabItems} />
        {activeTab === 'reservations' && <NotificationReservationDetail />}
        <QrScannerSheet open={activeTab === 'qr-checkin'} onClose={() => {
            const origin = location.state?.workspaceQrOriginIndex;
            if (Number.isInteger(origin) && window.history.state?.idx === origin + 1) navigate(-1);
            else navigate(hrefFor(contentTab), { replace: true });
        }} />
    </WorkspaceLayout>;
};

const styles = {
    list: { display: 'flex', flexDirection: 'column' },
    divider: { height: 1, background: colors.border.light },
};

export default BusinessPanel;
