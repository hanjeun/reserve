import { useLayoutEffect, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { RESERVATION_STATUS_FILTER_OPTIONS, RESERVATION_STATUS_LABELS } from '../../constants/status';
import { invalidateReservationData } from '../../hooks/invalidateAfterWrite';
import { reservationKeys, storeKeys } from '../../hooks/queryKeys';
import useAuthStore from '../../store/useAuthStore';
import Button from '../common/Button';
import RefreshButton from '../common/RefreshButton';
import FormInput from '../common/FormInput';
import FormSelect from '../common/FormSelect';
import FormTextArea from '../common/FormTextArea';
import SegmentedControl from '../common/SegmentedControl';
import AssistantReservationSkeleton from './AssistantReservationSkeleton';
import { matchesBusinessSession, storeLines, validBusinessTask } from './assistantBusinessRead';
import { applyBusinessOperation, bookingDecisions, decisionLabel, readBookings, readCustomers, readHistory, readQueue } from './assistantBusinessActions';

const scopeProps = { scope: PropTypes.object.isRequired, store: PropTypes.object.isRequired };
const selectProps = { ...scopeProps, choose: PropTypes.func.isRequired };
const requestOptions = { staleTime: 0, gcTime: 0, retry: false, refetchOnReconnect: false };
const bookingLabel = row => [row.code, row.day, row.time.slice(0, 5), row.guests + '명'].join(' · ');
const queueLabel = row => [row.day, row.number + '번', row.guests + '명'].join(' · ');
const customerSections = [{ value: 'visits', label: '고객' }, { value: 'noShow', label: '노쇼' }];
const confirmText = {
    approve: '예약을 승인하면 고객에게 안내될 수 있어요.',
    complete: '고객이 실제로 방문했는지 확인해 주세요. 방문 확인과 이용 완료가 기록돼요.',
    reject: '승인 대기 중인 예약을 거절해요. 입력한 사유는 고객에게 표시돼요.',
    cancel: '예약금이 없는 예약을 취소해요. 입력한 사유는 고객에게 표시돼요.',
    call: '대기 중인 첫 팀을 호출해요. 고객에게 안내될 수 있어요.',
    seat: '호출된 팀이 실제로 입장했는지 확인해 주세요. 입장 처리는 되돌릴 수 없어요.',
    create: '현장 대기 명단에 새 팀을 접수해요. 이름과 연락처는 입력하지 않아요.',
};

function usePrivateRead(scope, key, read) {
    return useQuery({
        ...requestOptions, queryKey: [...key, 'assistant', scope.memberId, scope.revision],
        queryFn: async ({ signal }) => {
            if (!validBusinessTask(scope)) throw new Error('Expired business request');
            const result = await read(signal);
            if (!validBusinessTask(scope) || signal.aborted) throw new Error('Expired business request');
            return result;
        },
    });
}

function Page({ query, page = 0, move, children }) {
    if (query.isPending) return <AssistantReservationSkeleton compact label="관리 내역 확인 중" />;
    if (query.isError) return <>
        <p role="alert">현재 내역을 확인하지 못했어요.</p>
        <Button size="sm" variant="ghost-sm" loading={query.isFetching} onClick={() => void query.refetch()}>다시 확인</Button>
    </>;
    return <>
        {query.data?.rows?.length === 0 ? <p>조건에 맞는 내역이 없어요.</p> : children}
        <div className="reserve-messenger-ai-preference-actions">
            {page > 0 && <Button size="sm" variant="ghost-sm" disabled={query.isFetching} onClick={() => move(page - 1)}>이전</Button>}
            {query.data?.more && <Button size="sm" variant="ghost-sm" disabled={query.isFetching} onClick={() => move(page + 1)}>다음</Button>}
            <RefreshButton loading={query.isFetching} onReload={() => query.refetch()} />
        </div>
    </>;
}
Page.propTypes = { query: PropTypes.object.isRequired, page: PropTypes.number, move: PropTypes.func, children: PropTypes.node };

function Bookings({ scope, store, choose, filters, setFilters }) {
    const operation = scope.task.operation;
    const available = RESERVATION_STATUS_FILTER_OPTIONS.filter(({ value }) => !operation
        || (['approve', 'reject'].includes(operation) ? value === 'PENDING' : ['CONFIRMED', 'UNCONFIRMED'].includes(value)));
    const { page, status = available[0].value } = filters;
    const result = usePrivateRead(scope, [...reservationKeys.manage(), 'booking', store.id, status, page],
        signal => readBookings(store, page, status, signal));
    return <>
        {available.length > 1 && <FormSelect aria-label="예약 상태" value={status} options={available}
            onChange={value => setFilters({ status: value, page: 0 })} />}
        <Page query={result} page={page} move={next => setFilters({ status, page: next })}>
            <ul className="reserve-messenger-ai-reservations">{result.data?.rows.map(item => {
                const actions = bookingDecisions(item).filter(action => !operation || action === operation);
                return <li key={item.id}>
                    {bookingLabel(item)}
                    <span>{RESERVATION_STATUS_LABELS[item.status]} · {item.free ? '예약금 없음' : '결제 여부와 금액은 예약 관리에서 확인해 주세요.'}</span>
                    {store.status === 'ACTIVE' && <div className="reserve-messenger-ai-preference-actions">
                        {actions.map(action => <Button size="sm" variant="ghost-sm" key={action} disabled={result.isFetching}
                            aria-label={item.code + ' ' + decisionLabel[action] + ' 검토'}
                            onClick={() => choose({ operation: action, item })}>{decisionLabel[action]}</Button>)}
                    </div>}
                    {operation && item.free && actions.length === 0 && <span>이 예약은 지금 {decisionLabel[operation]} 처리할 수 없어요.</span>}
                </li>;
            })}</ul>
        </Page>
    </>;
}
Bookings.propTypes = { ...selectProps, filters: PropTypes.object.isRequired, setFilters: PropTypes.func.isRequired };

function Queue({ scope, store, choose }) {
    const [guests, setGuests] = useState(1);
    const [team, setTeam] = useState(null);
    const result = usePrivateRead(scope, ['waiting', scope.revision, store.id], signal => readQueue(store, signal));
    const board = result.data;
    const waiting = board?.entries.filter(row => row.status === 'WAITING') ?? [];
    const called = board?.entries.filter(row => row.status === 'CALLED') ?? [];
    const selected = called.find(row => row.id === team);
    const operation = scope.task.operation;
    const active = store.status === 'ACTIVE' && !result.isFetching;
    return <Page query={result}>
        {board && <>
            {storeLines({ waitingPaused: board.paused, waitingIntakeMode: board.mode ?? store.waitingIntakeMode }, 'businessWaiting')
                .map(line => <p key={line}>{line}</p>)}
            <p>대기 {waiting.length}팀 · 호출 {called.length}팀</p>
            {(!operation || operation === 'call') && (waiting.length
                ? <Button size="sm" variant="secondary" disabled={!active}
                    onClick={() => choose({ operation: 'call', day: board.day, item: waiting[0] })}>
                    {queueLabel(waiting[0])} 호출
                </Button> : <p>호출할 팀이 없어요.</p>)}
            {(!operation || operation === 'seat') && (called.length
                ? <><FormSelect aria-label="입장할 팀" placeholder="호출한 팀을 선택해 주세요" value={selected?.id}
                    options={called.map(row => ({ value: row.id, label: queueLabel(row) }))} onChange={setTeam} />
                    <Button size="sm" variant="secondary" disabled={!selected || !active}
                        onClick={() => choose({ operation: 'seat', day: board.day, item: selected })}>입장 처리</Button></>
                : operation === 'seat' && <p>호출된 팀이 없어요.</p>)}
            {(!operation || operation === 'create') && !board.paused && <>
                <FormInput type="number" aria-label="현장 대기 인원" min={1} max={100} precision={0} inputMode="numeric"
                    suffix="명" value={guests} onChange={setGuests} />
                <Button size="sm" variant="secondary" disabled={!active || !Number.isInteger(guests) || guests < 1 || guests > 100}
                    onClick={() => choose({ operation: 'create', day: board.day, guests, clientRequestId: crypto.randomUUID() })}>
                    현장 접수
                </Button>
            </>}
        </>}
    </Page>;
}
Queue.propTypes = selectProps;

function CustomerHistory({ scope, store, customer }) {
    const [page, setPage] = useState(0);
    const history = usePrivateRead(scope, [...reservationKeys.manage(), 'history', store.id, customer.id, page],
        signal => readHistory(store, customer, page, signal));
    return <Page query={history} page={page} move={setPage}>
        <ul className="reserve-messenger-ai-reservations">{history.data?.rows.map(row =>
            <li key={row.id}>{row.day} {row.time} · {RESERVATION_STATUS_LABELS[row.status]}</li>)}</ul>
    </Page>;
}
CustomerHistory.propTypes = { ...scopeProps, customer: PropTypes.object.isRequired };

function Customers({ scope, store }) {
    const [page, setPage] = useState(0);
    const [selected, setSelected] = useState(null);
    const [section, setSection] = useState(scope.task.operation === 'noShow' ? 'noShow' : 'visits');
    const result = usePrivateRead(scope, [...reservationKeys.manage(), 'customers', store.id, section, page],
        signal => readCustomers(store, page, section, signal));
    const customer = result.data?.rows.find(row => row.id === selected);
    const move = next => { setSelected(null); setPage(next); };
    return <>
        {!scope.task.operation && <SegmentedControl aria-label="고객 목록" options={customerSections} value={section}
            onChange={value => { if (value !== section) { move(0); setSection(value); } }} />}
        <Page query={result} page={page} move={move}>
            <ul className="reserve-messenger-ai-reservations">{result.data?.rows.map((row, index) =>
                <li key={row.id}>
                    <Button size="sm" variant="ghost-sm" aria-expanded={row.id === selected} disabled={result.isFetching}
                        onClick={() => setSelected(row.id === selected ? null : row.id)}>{index + 1}. {row.name} · 방문 내역</Button>
                    {row.reservations != null && <span>예약 {row.reservations}건 · 방문 완료 {row.completed}건</span>}
                    <span>확정 노쇼 {row.noShows}건{row.latestVisit && ' · 최근 방문 ' + row.latestVisit}
                        {row.latestNoShow && ' · 최근 노쇼 ' + row.latestNoShow}</span>
                    {customer?.id === row.id && <CustomerHistory scope={scope} store={store} customer={row} />}
                </li>)}</ul>
        </Page>
    </>;
}
Customers.propTypes = scopeProps;

function Review({ intent, store, submit, close, disabled }) {
    const [reason, setReason] = useState('');
    const { operation, item } = intent;
    const hasReason = operation === 'reject' || operation === 'cancel';
    return <>
        <strong>{store.label} · {decisionLabel[operation]} 확인</strong>
        <p>{operation === 'create' ? intent.day + ' · ' + intent.guests + '명'
            : item.code ? bookingLabel(item) + ' · 예약금 0원' : queueLabel(item)}</p>
        <p>{confirmText[operation]}</p>
        {hasReason && <FormTextArea rows={3} value={reason} maxLength={200} showCount aria-label="고객에게 전달할 사유"
            placeholder="고객에게 전달할 사유를 입력해 주세요" onChange={event => setReason(event.target.value)} />}
        <div className="reserve-messenger-ai-preference-actions">
            <Button size="sm" variant="ghost-sm" onClick={close}>돌아가기</Button>
            <Button size="sm" variant={hasReason ? 'ghost-sm-danger' : 'primary'} disabled={disabled || hasReason && !reason.trim()}
                onClick={() => submit({ ...intent, reason: reason.trim() })}>{decisionLabel[operation]} 확인</Button>
        </div>
    </>;
}
Review.propTypes = { intent: PropTypes.object.isRequired, store: PropTypes.object.isRequired,
    submit: PropTypes.func.isRequired, close: PropTypes.func.isRequired, disabled: PropTypes.bool };

// 응답이 끊긴 현장 접수는 같은 작업을 다시 열어도 최초 요청 식별자로만 재시도해요.
const pendingEntries = new WeakMap();

export default function AssistantBusinessOperations({ scope, store, refreshing, onBusy }) {
    const { task, memberId, revision } = scope;
    const client = useQueryClient();
    const running = useRef(null);
    const [filters, setFilters] = useState({ page: 0 });
    const [intent, setIntent] = useState(null);
    const [pending, setPending] = useState(false);
    const [result, setResult] = useState(() => pendingEntries.get(task)?.has(store.id) ? { outcome: 'unknown' } : null);
    useLayoutEffect(() => () => {
        running.current?.abort();
        running.current = null;
        onBusy(false);
    }, [task, store.id, onBusy]);
    if (task.kind === 'customers') return <Customers store={store} scope={scope} />;
    const submit = async choice => {
        if (running.current || refreshing || !validBusinessTask(scope)) return;
        const request = new AbortController();
        running.current = request;
        const retrying = pendingEntries.get(task)?.has(store.id);
        if (choice.operation === 'create') {
            if (!pendingEntries.has(task)) pendingEntries.set(task, new Map());
            pendingEntries.get(task).set(store.id, choice);
        }
        onBusy(true);
        setPending(true);
        try {
            const receipt = await applyBusinessOperation(scope, store, choice, request.signal).catch(() => ({ outcome: 'changed' }));
            if (choice.operation === 'create' && (receipt.outcome === 'verified' || !retrying && receipt.outcome === 'changed')) {
                pendingEntries.get(task).delete(store.id);
            }
            if (matchesBusinessSession(useAuthStore.getState(), memberId, revision)) {
                const refresh = task.kind === 'businessWaiting' ? [
                    client.invalidateQueries({ queryKey: ['waiting', revision, store.id] }),
                    client.invalidateQueries({ queryKey: ['waiting-stores'] }),
                ] : [invalidateReservationData(client)];
                await Promise.allSettled([...refresh, client.invalidateQueries({ queryKey: storeKeys.my() })]);
            }
            if (!request.signal.aborted && validBusinessTask(scope)) {
                setIntent(null);
                setResult(receipt);
            }
        } finally {
            if (running.current === request) {
                running.current = null;
                onBusy(false);
                setPending(false);
            }
        }
    };
    if (pending) return <p role="status">가게와 처리 상태를 확인하고 있어요.</p>;
    if (intent) return <Review intent={intent} store={store} disabled={refreshing}
        close={() => setIntent(null)} submit={submit} />;
    if (result) {
        const retry = pendingEntries.get(task)?.get(store.id);
        return <>
            <p role={result.outcome === 'verified' ? 'status' : 'alert'}>{result.message || (result.outcome === 'unknown'
                ? '처리 결과를 확인하지 못했어요. 관리 화면에서 상태를 확인해 주세요.'
                : '현재 상태를 확인하지 못했거나 조건이 바뀌어 처리하지 않았어요.')}</p>
            {retry ? <Button size="sm" variant="secondary" onClick={() => setIntent(retry)}>같은 접수로 다시 확인</Button>
                : result.outcome !== 'unknown' && <Button size="sm" variant="ghost-sm" onClick={() => setResult(null)}>목록 다시 보기</Button>}
        </>;
    }
    const choose = value => { if (!refreshing && validBusinessTask(scope)) setIntent(value); };
    return task.kind === 'businessWaiting' ? <Queue store={store} scope={scope} choose={choose} />
        : <Bookings store={store} scope={scope} choose={choose} filters={filters} setFilters={setFilters} />;
}
AssistantBusinessOperations.propTypes = { ...scopeProps, refreshing: PropTypes.bool, onBusy: PropTypes.func.isRequired };
