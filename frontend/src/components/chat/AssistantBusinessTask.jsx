import { lazy, Suspense, useLayoutEffect, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { invalidateStoreData } from '../../hooks/invalidateAfterWrite';
import { reservationKeys, storeKeys } from '../../hooks/queryKeys';
import { queryErrorStatus } from '../../hooks/queryReadPolicy';
import useMemberPlan from '../../hooks/useMemberPlan';
import storeService from '../../services/storeService';
import useAuthStore from '../../store/useAuthStore';
import { currentTask } from '../../utils/assistantTasks';
import Button from '../common/Button';
import FormSelect from '../common/FormSelect';
import SegmentedControl from '../common/SegmentedControl';
import { onFilterSelect } from '../common/filterSelection';
import TextLink from '../common/TextLink';
import AssistantReservationSkeleton from './AssistantReservationSkeleton';
import AssistantBusinessOperations from './AssistantBusinessOperations';
import AssistantPolicyTransfer from './AssistantPolicyTransfer';
import { approvalLabel, businessReads, businessStore, canChangeApproval, compareOwnedStores, matchesBusinessSession as matches,
    storeLines, validBusinessTask as valid } from './assistantBusinessRead';

const VirtualRows = lazy(() => import('./AssistantVirtualRows'));

const links = {
    stores: [['가게 수정', '/store/#/edit'], ['내 가게', '/my-stores']],
    policy: [['예약 정책 수정', '/store/#/edit']],
    hours: [['영업 시간·휴무 수정', '/store/#/edit']],
    closure: [['내 가게에서 영업 종료 검토', '/my-stores']],
    analytics: [['통계 · 분석', '/business?tab=analytics&statisticsStore=#&statisticsRange=@range']],
    customers: [['고객 관리', '/business?tab=customers&customerStore=#'], ['노쇼 관리', '/business?tab=no-show&noShowStore=#']],
    businessBooking: [['예약 관리', '/business?tab=reservations&reservationStore=#']],
    businessWaiting: [['웨이팅 관리', '/business?tab=waiting&waitingStore=#']],
    news: [['가게 소식 관리', '/business?tab=news&newsStore=#']],
    businessChat: [['채팅 관리', '/business?tab=chat-intro&chatIntroStore=#'], ['가게 AI 답변', '/business?tab=ai-support&aiSupportStore=#']],
};
const queryOptions = { retry: false, gcTime: 0, staleTime: 0 };
const ranges = [7, 30, 90].map(days => ({ value: days + 'd', label: days + '일' }));
const DEFAULT_RANGE = '30d';
const scopeProps = {
    task: PropTypes.object.isRequired, memberId: PropTypes.oneOfType([PropTypes.number, PropTypes.string]).isRequired,
    revision: PropTypes.number.isRequired,
};
const invalid = () => { throw new Error('Invalid business task'); };

function ReadState({ query, children }) {
    if (query.isError) return <div className="reserve-messenger-ai-booking">
        <p role="alert">최신 정보를 확인하지 못했어요.</p>
        <Button size="sm" variant="ghost-sm" loading={query.isFetching} onClick={() => void query.refetch()}>다시 확인</Button>
    </div>;
    if (query.isPending) return <AssistantReservationSkeleton label="가게 정보 확인 중" compact />;
    return children;
}
ReadState.propTypes = { query: PropTypes.object.isRequired, children: PropTypes.node };

function Approval({ store, scope, refreshing }) {
    const [choice, setChoice] = useState(null);
    const request = useRef(null);
    const client = useQueryClient();
    useLayoutEffect(() => () => { request.current = null; }, [store.id, scope.task]);
    const update = useMutation({
        retry: false, gcTime: 0,
        mutationFn: async intent => {
            const active = () => valid(scope) && request.current === intent;
            if (!active()) invalid();
            const latest = businessStore(await storeService.getStoreForEdit(store.id), scope.memberId);
            if (!active() || latest?.id !== store.id || latest.publicId !== store.publicId || latest.name !== intent.name
                || !canChangeApproval(latest) || latest.autoApprovalEnabled !== intent.from) invalid();
            const result = await storeService.toggleAutoApproval(store.id, !intent.from, intent.from);
            const saved = businessStore(result, scope.memberId);
            if (!active() || saved?.id !== store.id || saved.publicId !== store.publicId || saved.autoApprovalEnabled !== !intent.from) invalid();
            return saved.autoApprovalEnabled;
        },
        onSettled: async () => {
            if (matches(useAuthStore.getState(), scope.memberId, scope.revision)) await invalidateStoreData(client);
            request.current = null;
        },
    });
    const confirming = choice && choice.from === store.autoApprovalEnabled && choice.name === store.name;
    const alreadySet = typeof scope.task.approvalEnabled === 'boolean' && scope.task.approvalEnabled === store.autoApprovalEnabled;
    if (update.isPending) return <p role="status">가게와 승인 방식을 다시 확인하고 있어요.</p>;
    return <>
        {update.isError && <p role="alert">{queryErrorStatus(update.error) === 409
            ? '예약 설정이 바뀌었어요. 다시 확인해 주세요.' : '승인 방식 변경을 확인하지 못했어요. 현재 설정을 다시 확인해 주세요.'}</p>}
        {update.isSuccess && <p role="status">{store.autoApprovalEnabled === update.data
            ? '예약을 ' + approvalLabel(update.data) + '으로 변경했어요.' : '저장 후 승인 방식이 달라졌어요. 현재 설정을 확인해 주세요.'}</p>}
        {alreadySet && update.isIdle && canChangeApproval(store)
            && <p role="status">이미 {approvalLabel(store.autoApprovalEnabled)}으로 설정되어 있어요.</p>}
        {!alreadySet && canChangeApproval(store) && (confirming ? <>
            <p>{store.label} · {approvalLabel(choice.from)} → {approvalLabel(!choice.from)}</p>
            <p>{choice.from ? '새 예약은 직접 확인하고 승인해야 해요.' : '새 예약을 자동으로 승인해요.'}</p>
            <div className="reserve-messenger-ai-preference-actions">
                <Button size="sm" variant="primary" disabled={refreshing} onClick={() => {
                    if (request.current || !valid(scope)) return;
                    request.current = choice;
                    setChoice(null);
                    update.mutate(choice);
                }}>변경하기</Button>
                <Button size="sm" variant="ghost-sm" onClick={() => setChoice(null)}>취소</Button>
            </div>
        </> : <Button size="sm" variant="secondary" disabled={refreshing} onClick={() => {
            if (!valid(scope)) return;
            update.reset();
            setChoice({ from: store.autoApprovalEnabled, name: store.name });
        }}>자동 승인 {store.autoApprovalEnabled ? '끄기' : '켜기'}</Button>)}
    </>;
}
Approval.propTypes = { store: PropTypes.object.isRequired, scope: PropTypes.shape(scopeProps).isRequired, refreshing: PropTypes.bool };

function StoreFigures({ scope, store, range }) {
    const { task, memberId, revision } = scope;
    const base = task.kind === 'businessBooking' ? reservationKeys.manage()
        : task.kind === 'analytics' ? storeKeys.statistics(store.id, range) : storeKeys.all();
    const query = useQuery({
        ...queryOptions, queryKey: [...base, 'assistant', memberId, revision, task.kind, store.id],
        queryFn: async ({ signal }) => {
            if (!valid(scope)) invalid();
            const lines = await businessReads[task.kind](store.id, range);
            if (signal.aborted || !valid(scope)) invalid();
            return lines;
        },
    });
    return <ReadState query={query}>{query.data?.map(line => <p key={line}>{line}</p>)}</ReadState>;
}
StoreFigures.propTypes = { store: PropTypes.object.isRequired, scope: PropTypes.shape(scopeProps).isRequired, range: PropTypes.string };

function ComparisonRows({ rows }) {
    const viewport = useRef(null);
    const [expanded, setExpanded] = useState(false);
    const row = store => <>{store.name}<span>예약 {store.reservations}건 · 방문 완료 {store.completed}건</span></>;
    const all = () => <ul className="reserve-messenger-ai-reservations">
        {rows.map(store => <li key={store.publicId}>{row(store)}</li>)}
    </ul>;
    if (rows.length <= 12) return all();
    return <>
        <Button size="sm" variant="ghost-sm" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            {expanded ? '목록 접기' : '전체 목록 펼치기'}
        </Button>
        {expanded ? all() : <div role="region" aria-label={'가게 비교 ' + rows.length + '곳'} tabIndex={0}
            className="reserve-messenger-ai-result" ref={viewport} style={{ height: 260, overflow: 'auto' }}>
            <Suspense fallback={<AssistantReservationSkeleton label="가게 비교 준비 중" compact />}>
                <VirtualRows viewport={viewport} count={rows.length} row={index => row(rows[index])} />
            </Suspense>
        </div>}
    </>;
}
ComparisonRows.propTypes = { rows: PropTypes.array.isRequired };

function Comparison({ stores, scope, onNavigate, range }) {
    const plan = useMemberPlan(stores.length > 1);
    const allowed = plan.data?.business === true && plan.data.pro === true && !plan.isError && !plan.isFetching;
    const rows = useQuery({
        ...queryOptions, enabled: allowed && stores.length > 1,
        queryKey: [...storeKeys.comparison(scope.memberId, scope.revision, range), 'assistant', stores.map(row => row.id)],
        queryFn: async ({ signal }) => {
            if (!valid(scope)) invalid();
            const result = await compareOwnedStores(stores, signal, range);
            if (signal.aborted || !valid(scope)) invalid();
            return result;
        },
    });
    if (stores.length < 2) return <p>가게가 두 곳 이상이어야 비교할 수 있어요.</p>;
    return <ReadState query={plan}>
        {plan.isFetching ? <AssistantReservationSkeleton label="요금제 확인 중" compact />
            : !allowed ? <p>여러 가게 비교는 사업자 프로 플랜에서 이용할 수 있어요.</p>
                : <ReadState query={rows}>
                    <p>최근 {range.slice(0, -1)}일 · 가게별 예약 및 방문 완료</p>
                    {rows.data?.length ? <ComparisonRows rows={rows.data} /> : <p>비교할 가게가 없어요.</p>}
                </ReadState>}
        <TextLink to={'/business?tab=analytics&statisticsRange=' + range} onClick={onNavigate}>통계 · 분석</TextLink>
    </ReadState>;
}
Comparison.propTypes = { stores: PropTypes.array.isRequired, scope: PropTypes.shape(scopeProps).isRequired,
    onNavigate: PropTypes.func.isRequired, range: PropTypes.string.isRequired };

export default function AssistantBusinessTask({ kind, memberId, revision, task, onNavigate }) {
    const [selected, setSelected] = useState(null);
    const [busy, setBusy] = useState(false);
    const [range, setRange] = useState(() => ranges.some(row => row.value === task?.range) ? task.range : DEFAULT_RANGE);
    const scope = { task, memberId, revision };
    const signedIn = useAuthStore(state => matches(state, memberId, revision));
    const enabled = signedIn && currentTask(task) && task.kind === kind && (kind === 'comparison' || Object.hasOwn(links, kind));
    const query = useQuery({
        ...queryOptions, enabled, queryKey: [...storeKeys.my(), 'assistant', memberId, revision],
        queryFn: async ({ signal }) => {
            if (!valid(scope)) invalid();
            const data = await storeService.getMyStores();
            if (signal.aborted || !valid(scope) || !Array.isArray(data)) invalid();
            const business = data.filter(row => row?.personalRegistration !== true);
            const names = new Set();
            const repeated = new Set();
            for (const row of business) {
                if (names.has(row?.name)) repeated.add(row?.name);
                names.add(row?.name);
            }
            const stores = business.map(row => {
                const store = businessStore(row, memberId);
                if (!store) invalid();
                const label = repeated.has(store.name) ? store.name + ' · ' + (row.address || '가게 번호 ' + store.id) : store.name;
                return { ...store, label };
            });
            if (new Set(stores.map(row => row.id)).size !== stores.length) invalid();
            return stores;
        },
    });
    if (!enabled) return <p role="status">사업자 계정과 요청 유효 시간을 확인해 주세요.</p>;
    const stores = query.data ?? [];
    const store = selected === null && stores.length === 1 ? stores[0] : stores.find(row => row.id === selected);
    return <ReadState query={query}>
        {stores.length > 0 && (kind === 'analytics' || kind === 'comparison' && stores.length > 1)
            && <SegmentedControl aria-label="통계 기간" options={ranges} value={range}
                onChange={onFilterSelect(range, DEFAULT_RANGE, setRange)} />}
        {!stores.length ? <TextLink to="/store/register" onClick={onNavigate}>사업자 가게 등록하기</TextLink>
            : kind === 'comparison' ? <Comparison stores={stores} scope={scope} onNavigate={onNavigate} range={range} />
                : <div className="reserve-messenger-ai-booking">
                    {stores.length > 1 || !store ? <FormSelect aria-label="관리할 가게" placeholder="가게를 선택해 주세요"
                        value={store?.id} disabled={busy} onChange={setSelected} options={stores.map(row => ({ value: row.id, label: row.label }))} />
                        : <strong>{store.label}</strong>}
                    {store && <>
                        {kind !== 'businessWaiting' && storeLines(store, kind).map(line => <p key={line}>{line}</p>)}
                        {kind === 'policy' && <AssistantPolicyTransfer key={store.publicId} store={store} scope={scope}
                            onNavigate={onNavigate} refreshing={query.isFetching}>
                            <Approval store={store} scope={scope} refreshing={query.isFetching} />
                        </AssistantPolicyTransfer>}
                        {Object.hasOwn(businessReads, kind) && <StoreFigures scope={scope} store={store} range={range} />}
                        {['businessBooking', 'businessWaiting', 'customers'].includes(kind)
                            && <AssistantBusinessOperations key={store.publicId + kind + task.expiresAt} scope={scope} store={store}
                                refreshing={query.isFetching} onBusy={setBusy} />}
                        {links[kind].map(([label, path]) => <TextLink key={label}
                            to={path.replace('#', store.id).replace('@range', range)} onClick={onNavigate}>
                            {label}
                        </TextLink>)}
                    </>}
                </div>}
    </ReadState>;
}
AssistantBusinessTask.propTypes = { ...scopeProps, kind: PropTypes.string.isRequired, onNavigate: PropTypes.func.isRequired };
