import { useContext, useEffect, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, DataState, FilterToolbar, FormField, FormInput, FormModal } from '../common';
import ListFilter from '../common/ListFilter';
import IconTool from '../common/IconTool';
import { QrcodeOutlined } from '../common/icons';
import { AnimatedListingContent } from '../common/AnimatedContent';
import FieldRequirement from '../common/FieldRequirement';
import StoreListViewToggle from '../store/StoreListViewToggle';
import { useMyStores, useQueryParamsState } from '../../hooks';
import useViewModeParam from '../../hooks/useViewModeParam';
import useInitialLoading from '../../hooks/useInitialLoading';
import useMessage from '../../hooks/useMessage';
import useAuthStore from '../../store/useAuthStore';
import waitingService from '../../services/waitingService';
import useWaitingEvents from '../../hooks/useWaitingEvents';
import WaitingQrModal from '../waiting/WaitingQrModal';
import WaitingDetailModal from '../waiting/WaitingDetailModal';
import { WaitingTabSkeleton } from '../waiting/WaitingSkeleton';
import useListRefreshAnchor from '../../hooks/useListRefreshAnchor';
import useListSelectionMotion from '../../hooks/useListSelectionMotion';
import useLiveUpdatesStatus from '../../hooks/useLiveUpdatesStatus';
import { WorkspaceActivityContext } from '../layout/workspaceActivity';
import { isBlockingListReadError, isReadAccessDenied } from '../../hooks/liveUpdateQueries';

const QUERY_DEFAULTS = Object.freeze({ waitingStore: '', waitingSearch: '', waitingStatus: 'ACTIVE' });
const STATUS_LABELS = Object.freeze({ WAITING: '대기 중', CALLED: '호출됨', SEATED: '입장 완료', CANCELLED: '취소됨' });
const STATUS_OPTIONS = Object.freeze([
    { value: 'ACTIVE', label: '진행 중' },
    { value: 'ALL', label: '전체 상태' },
    ...Object.entries(STATUS_LABELS).map(([value, label]) => ({ value, label })),
]);
const KST_TIME = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const isActive = entry => entry.status === 'WAITING' || entry.status === 'CALLED';
const dateLabel = date => /^\d{4}-\d{2}-\d{2}$/.test(date || '')
    ? `${Number(date.slice(5, 7))}월 ${Number(date.slice(8, 10))}일` : '';
const timeLabel = value => {
    const date = new Date(value);
    return value && !Number.isNaN(date.getTime()) ? KST_TIME.format(date) : '';
};

function WaitingEntry({ entry, businessDate, view, busy, changing, onChange, onCancel, onOpenDetail }) {
    const active = isActive(entry);
    const content = <div className="reserve-waiting-entry-content">
            <div className="reserve-waiting-entry-head">
                <button type="button" className={'reserve-waiting-number reserve-waiting-detail-trigger' + (view === 'cards' ? ' reserve-tap-card__trigger' : '')}
                    aria-label={`${entry.entryNumber}번 웨이팅 상세 보기`} onClick={() => onOpenDetail(entry.id)}>{entry.entryNumber}번</button>
                <span className="reserve-waiting-status" data-status={entry.status}>{STATUS_LABELS[entry.status] || '상태 확인'}</span>
            </div>
            <div className="reserve-waiting-name">{entry.displayName || '이름 미입력'}<span>{entry.partySize}명</span></div>
            <div className="reserve-waiting-times">
                {entry.businessDate !== businessDate && <span>{dateLabel(entry.businessDate)} 접수</span>}
                <span>접수 <time dateTime={entry.createdAt}>{timeLabel(entry.createdAt)}</time></span>
                {entry.calledAt && <span>호출 <time dateTime={entry.calledAt}>{timeLabel(entry.calledAt)}</time></span>}
                {entry.finishedAt && <span>{entry.status === 'SEATED' ? '입장' : '취소'} <time dateTime={entry.finishedAt}>{timeLabel(entry.finishedAt)}</time></span>}
            </div>
        </div>;
    const actions = active && <div className="reserve-waiting-actions">
            <Button variant="danger" size="sm" disabled={busy}
                aria-label={`${entry.entryNumber}번 접수 취소`} onClick={() => onCancel(entry)}>취소</Button>
            <Button variant="primary" size="sm" disabled={busy} loading={changing}
                aria-label={`${entry.entryNumber}번 ${entry.status === 'WAITING' ? '호출' : '입장 처리'}`}
                onClick={() => onChange(entry, entry.status === 'WAITING' ? 'CALLED' : 'SEATED')}>
                {entry.status === 'WAITING' ? '호출' : '입장'}
            </Button>
        </div>;
    return <li className={view === 'cards' ? 'reserve-waiting-card-entry' : 'reserve-waiting-entry'}
        aria-label={`${entry.entryNumber}번 대기 접수`} data-list-item-id={`waiting:${entry.id}`}>
        {view === 'cards' ? <Card className="reserve-waiting-card reserve-tap-card">
            <Card.Body><div className="reserve-waiting-card-body">{content}{actions}</div></Card.Body>
        </Card> : <>{content}{actions}</>}
    </li>;
}
WaitingEntry.propTypes = { entry: PropTypes.object.isRequired, businessDate: PropTypes.string,
    view: PropTypes.oneOf(['list', 'cards']).isRequired,
    busy: PropTypes.bool, changing: PropTypes.bool, onChange: PropTypes.func.isRequired, onCancel: PropTypes.func.isRequired,
    onOpenDetail: PropTypes.func.isRequired };

function WaitingBoard({ store, stores, storesLoading, storesError, refetchStores, board, queryKey,
    revision, view, search, onSearchChange, status }) {
    const storeId = store?.id;
    const listRef = useRef(null);
    const queryClient = useQueryClient();
    const { message, confirm } = useMessage();
    const alive = useRef(true);
    const controllers = useRef(new Set());
    const operation = useRef(null);
    const [pending, setPending] = useState(null);
    const [open, setOpen] = useState(false);
    const [qrOpen, setQrOpen] = useState(false);
    const [detailId, setDetailId] = useState(null);
    const [draft, setDraft] = useState({ displayName: '', partySize: 1 });
    const [fieldErrors, setFieldErrors] = useState({});
    const clientRequestId = useRef(null);
    const accessLost = isReadAccessDenied(board.error) || isReadAccessDenied(storesError);
    const [previousAccessLost, setPreviousAccessLost] = useState(accessLost);
    if (previousAccessLost !== accessLost) {
        setPreviousAccessLost(accessLost);
        if (accessLost) { setOpen(false); setQrOpen(false); setDetailId(null); }
    }

    useEffect(() => {
        alive.current = true;
        const requests = controllers.current;
        return () => { alive.current = false; requests.forEach(controller => controller.abort()); requests.clear(); };
    }, []);
    const isCurrent = () => alive.current && revision === useAuthStore.getState().sessionRevision;
    const refresh = () => queryClient.invalidateQueries({ queryKey, exact: true });
    const retryReads = () => Promise.allSettled([...(board.error ? [refresh()] : []), ...(storesError ? [refetchStores()] : [])]);

    const write = async (key, send, success, afterSuccess) => {
        if (!isCurrent() || operation.current !== null || !storeId || storesError || accessLost) return;
        const controller = new AbortController();
        controllers.current.add(controller);
        operation.current = key;
        setPending(key);
        try {
            const saved = await send(controller.signal);
            if (!isCurrent()) return;
            queryClient.setQueryData(queryKey, current => {
                if (!current || saved?.storeId !== storeId || !saved.id) return current;
                const exists = current.entries.some(entry => entry.id === saved.id);
                return { ...current, entries: exists ? current.entries.map(entry => entry.id === saved.id ? saved : entry)
                    : [...current.entries, saved] };
            });
            if (key === 'intake' && saved?.storeId === storeId && Array.isArray(saved.entries)) {
                queryClient.setQueryData(queryKey, saved);
                void refetchStores();
            }
            afterSuccess?.(saved);
            message.success(success);
            void refresh();
        } catch (error) {
            if (!isCurrent() || error?.isStaleSession || controller.signal.aborted) return;
            message.error(error?.message || '처리하지 못했어요. 다시 시도해주세요.');
            void refresh();
        } finally {
            controllers.current.delete(controller);
            operation.current = null;
            if (isCurrent()) setPending(null);
        }
    };
    const changeStatus = (entry, status) => write(entry.id,
        signal => waitingService.updateStatus(storeId, entry.id, status, signal),
        status === 'CALLED' ? `${entry.entryNumber}번을 호출했어요.` : `${entry.entryNumber}번을 입장 처리했어요.`);
    const cancel = entry => {
        if (!isCurrent() || operation.current !== null || !isActive(entry)) return;
        confirm({ title: `${entry.entryNumber}번 접수를 취소할까요?`, content: '취소한 접수는 다시 대기 상태로 바꿀 수 없어요.',
            okText: '접수 취소', cancelText: '돌아가기', okButtonProps: { danger: true },
            onOk: () => write('cancel', signal => waitingService.updateStatus(storeId, entry.id, 'CANCELLED', signal), '대기 접수를 취소했어요.') });
    };
    const changeDraft = (key, value) => {
        if (operation.current !== null) return;
        if (draft[key] !== value) clientRequestId.current = null;
        setDraft(current => ({ ...current, [key]: value }));
        setFieldErrors({});
    };
    const submit = () => {
        if (!isCurrent() || operation.current !== null) return;
        const displayName = draft.displayName.trim();
        const partySize = draft.partySize;
        const errors = {};
        if (displayName.length > 40) errors.displayName = '표시 이름은 40자까지 입력해주세요.';
        if (!Number.isInteger(partySize) || partySize < 1 || partySize > 100) errors.partySize = '인원은 1명부터 100명까지 입력해주세요.';
        setFieldErrors(errors);
        if (Object.keys(errors).length) return;
        clientRequestId.current ??= crypto.randomUUID();
        return write('create', signal => waitingService.create(storeId,
            { displayName: displayName || undefined, partySize, clientRequestId: clientRequestId.current }, signal),
        '대기 접수를 등록했어요.', () => { setOpen(false); clientRequestId.current = null; });
    };
    const showForm = () => {
        if (!isCurrent() || operation.current !== null) return;
        setDraft({ displayName: '', partySize: 1 });
        setFieldErrors({});
        clientRequestId.current = null;
        setOpen(true);
    };
    const entries = board.data?.entries || [];
    const blockingError = isBlockingListReadError(board.error, entries);
    useListRefreshAnchor(listRef, `${storeId}:${view}:${search}:${status}`, board.isFetching, board.data);
    const detailEntry = entries.find(entry => entry.id === detailId);
    const detail = detailEntry ? { entry: detailEntry, storeName: store?.name } : null;
    const active = entries.filter(isActive);
    const keyword = search.trim().toLocaleLowerCase('ko-KR');
    const matches = entry => !keyword || `${entry.entryNumber}번 ${entry.displayName || '이름 미입력'}`
        .toLocaleLowerCase('ko-KR').includes(keyword);
    const visibleEntries = entries.filter(entry => matches(entry)
        && (status === 'ALL' || (status === 'ACTIVE' ? isActive(entry) : entry.status === status)));
    useListSelectionMotion(listRef, {
        selection: JSON.stringify([keyword, status]), view: `${storeId}:${view}`,
        ids: visibleEntries.map(entry => entry.id), ready: !storesLoading && !board.isLoading && !blockingError,
    });
    const entryClass = `reserve-waiting-entries reserve-waiting-entries--${view}${view === 'cards' ? ' rsv-store-grid' : ''}`;
    const busy = pending !== null || Boolean(storesError) || accessLost;
    const paused = board.data?.waitingPaused === true;
    const intakeMode = board.data?.waitingIntakeMode ?? store?.waitingIntakeMode ?? 'OFF';
    if (storesLoading || board.isLoading) return <WaitingTabSkeleton showFilters={false} view={view}
        intakeMode={store?.waitingIntakeMode ?? 'BOTH'} paused={store?.waitingPaused === true} />;
    let content;
    let notice;
    if (storesError && !stores.length) content = <DataState state="error" kind="store" subject="가게 목록" error={storesError} onRetry={refetchStores} />;
    else if (!store) content = <DataState state="empty" kind="store" title="등록된 가게가 없어요." />;
    else {
        notice = <>
            <div className="reserve-waiting-summary">
                <div className="reserve-waiting-board-info">
                    <div><h3>대기 명단</h3><p>{board.data
                        ? `${dateLabel(board.data.businessDate)} · 대기 ${active.filter(entry => entry.status === 'WAITING').length}팀 · 호출 ${active.filter(entry => entry.status === 'CALLED').length}팀`
                        : '대기 현황을 확인하지 못했어요.'}</p></div>
                    {['ONSITE', 'BOTH'].includes(intakeMode) && <IconTool label="현장 접수 QR" icon={<QrcodeOutlined aria-hidden="true" />}
                        disabled={paused || busy || !board.data} onClick={() => setQrOpen(true)} />}
                </div>
                <div className="reserve-waiting-actions">
                    <Button variant={paused ? 'primary' : 'outline'} size="sm" disabled={busy || !board.data} loading={pending === 'intake'}
                        onClick={() => write('intake', signal => waitingService.updateIntake(storeId, !paused, signal),
                            paused ? '웨이팅 접수를 시작했어요.' : '신규 접수를 중지했어요. 기존 대기는 유지돼요.')}>
                        {paused ? '접수 시작' : '접수 중지'}
                    </Button>
                    <Button variant="primary" size="sm" disabled={busy || paused || !board.data} onClick={showForm}>대기 접수</Button>
                </div>
            </div>
            {board.data && <p className="reserve-waiting-form-help" role="status">{paused ? '신규 접수를 잠시 중지했어요. 기존 대기는 호출·입장 처리할 수 있어요.'
                : intakeMode === 'OFF' ? '직원 접수를 받고 있어요. 고객 접수 방식은 가게 수정에서 설정할 수 있어요.' : '웨이팅 접수를 받고 있어요.'}</p>}
            {board.error && board.data && !blockingError && <DataState compact state="error" kind="waiting" requestType="refresh" subject="대기 명단" error={board.error} onRetry={retryReads} retrying={board.isFetching || storesLoading} />}
        </>;
        content = blockingError ? <DataState state="error" kind="waiting" subject="대기 명단"
            error={board.error} onRetry={retryReads} retrying={board.isFetching || storesLoading} />
            : visibleEntries.length ? <ul ref={listRef} className={entryClass} aria-label="대기 접수 목록">
            {visibleEntries.map(entry => <WaitingEntry key={entry.id} entry={entry} businessDate={board.data?.businessDate} view={view}
                busy={busy} changing={pending === entry.id} onChange={changeStatus} onCancel={cancel} onOpenDetail={setDetailId} />)}
        </ul> : <DataState state="empty" kind="waiting"
            title={keyword ? '검색에 맞는 대기 접수가 없어요.'
                : status === 'ACTIVE' ? '대기 중인 팀이 없어요.' : '선택한 상태의 대기 접수가 없어요.'}
            description={keyword ? '이름이나 대기번호를 다시 확인해주세요.'
                : status === 'ACTIVE' ? '손님이 오면 대기 접수를 등록해주세요.' : '다른 상태를 선택해 확인해주세요.'} />;
    }

    return <>
        <FilterToolbar search={{ value: search, onChange: onSearchChange, placeholder: '이름, 대기번호로 검색' }}
            onReload={store ? refresh : refetchStores} loading={storesLoading || board.isFetching} autoRefreshDomain="WAITING" />
        <AnimatedListingContent motionKey={view} notice={<>
            {storesError && !board.error && stores.length > 0 && <DataState compact state="error" kind="store" requestType="refresh" subject="가게 목록" error={storesError} onRetry={refetchStores} />}
            {notice}
        </>}>{content}</AnimatedListingContent>
        {!accessLost && <WaitingQrModal open={qrOpen} storeId={storeId} onClose={() => setQrOpen(false)} />}
        {!accessLost && <WaitingDetailModal detail={detail} open={Boolean(detail)} onClose={() => setDetailId(null)} />}
        {!accessLost && <FormModal title="대기 접수" open={open} mobileSize="content" width={440}
            onClose={() => { if (operation.current === null) setOpen(false); }} onSubmit={submit}
            submitting={pending === 'create'} submitText="접수하기" submitDisabled={busy}>
            <p className="reserve-waiting-form-help">이름 없이 대기번호로도 접수할 수 있어요.</p>
            <FormField label={<>표시 이름 <FieldRequirement /></>} error={fieldErrors.displayName}>
                <FormInput aria-label="대기 표시 이름" value={draft.displayName} maxLength={40} showCount disabled={busy}
                    placeholder="이름 또는 별칭" autoComplete="off" onChange={event => changeDraft('displayName', event.target.value)} />
            </FormField>
            <FormField label="인원" error={fieldErrors.partySize}>
                <FormInput type="number" aria-label="대기 인원" value={draft.partySize} min={1} max={100} precision={0}
                    suffix="명" inputMode="numeric" disabled={busy} onChange={value => changeDraft('partySize', value)} />
            </FormField>
        </FormModal>}
    </>;
}
WaitingBoard.propTypes = { store: PropTypes.object, stores: PropTypes.array.isRequired, storesLoading: PropTypes.bool,
    storesError: PropTypes.object, refetchStores: PropTypes.func.isRequired, board: PropTypes.object.isRequired, queryKey: PropTypes.array.isRequired,
    revision: PropTypes.number.isRequired, view: PropTypes.string.isRequired,
    search: PropTypes.string.isRequired, onSearchChange: PropTypes.func.isRequired,
    status: PropTypes.string.isRequired };

export default function WaitingTab() {
    const { stores, loading, error, refetch } = useMyStores({ businessOnly: true });
    const revision = useAuthStore(state => state.sessionRevision);
    const [{ waitingStore, waitingSearch, waitingStatus }, setParams] = useQueryParamsState(QUERY_DEFAULTS, { privateKeys: ['waitingSearch'] });
    const [searchParams] = useSearchParams();
    const [view, setView] = useViewModeParam(searchParams, 'list');
    const store = stores.find(item => String(item.id) === waitingStore) ?? stores[0] ?? null;
    const storeId = store?.id;
    const status = STATUS_OPTIONS.some(option => option.value === waitingStatus) ? waitingStatus : 'ACTIVE';
    const live = useLiveUpdatesStatus();
    const activeWorkspace = useContext(WorkspaceActivityContext);
    useWaitingEvents(Boolean(storeId) && !error);
    const queryKey = ['waiting', revision, storeId];
    const board = useQuery({ queryKey, queryFn: ({ signal }) => waitingService.getBoard(storeId, signal),
        enabled: activeWorkspace && Boolean(storeId) && (!error || stores.length > 0), retry: false, staleTime: 10_000,
        placeholderData: undefined, refetchInterval: live.present ? false : 30_000,
        refetchIntervalInBackground: false, refetchOnWindowFocus: !live.present, refetchOnReconnect: false });
    const firstLoading = useInitialLoading(loading || board.isLoading);
    useEffect(() => {
        if (store && waitingStore !== String(store.id)) setParams({ waitingStore: String(store.id) });
    }, [store, waitingStore, setParams]);
    if (firstLoading) return <WaitingTabSkeleton view={view}
        intakeMode={store?.waitingIntakeMode ?? 'BOTH'} paused={store?.waitingPaused === true} />;
    // 필터의 닫힘 모션은 유지하고, 가게가 바뀌면 이전 가게의 쓰기 요청만 취소해요.
    return <div className="reserve-waiting-tab" key={revision}>
        <div className="reserve-explore-filters reserve-waiting-filters" aria-label="웨이팅 목록 필터">
            <div className="reserve-waiting-view-toggle">
                <StoreListViewToggle view={view} onChange={setView} disabled={loading || board.isLoading} />
            </div>
            <div className="reserve-waiting-filter-options">
                <ListFilter label="웨이팅 필터" onApply={changes => setParams(changes)}
                    disabled={loading || Boolean(error) && !stores.length} selects={[
                        { key: 'waitingStore', ariaLabel: '웨이팅을 관리할 가게', value: storeId ? String(storeId) : undefined,
                            options: stores.map(item => ({ value: String(item.id), label: item.name })), loading },
                        { key: 'waitingStatus', ariaLabel: '대기 접수 상태', value: status, options: STATUS_OPTIONS },
                    ]} />
            </div>
        </div>
        <WaitingBoard key={storeId ?? 'none'} store={store} stores={stores}
            storesLoading={loading} storesError={error} refetchStores={refetch} board={board} queryKey={queryKey}
            revision={revision} view={view} status={status}
            search={waitingSearch} onSearchChange={event => setParams({ waitingSearch: event.target.value })} />
    </div>;
}
