import { Activity, lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import PropTypes from 'prop-types';
import { Form } from 'antd';
import { Link } from 'react-router-dom';
import { useIsFetching, useQuery, useQueryClient } from '@tanstack/react-query';
import { live, sent, useLocalWatch, useWatchAction, valid, watchPreview } from './assistantWatchState';
import { currentTask } from '../../utils/assistantTasks';
import { watchClock, watchDeadline, watchRequest } from '../../utils/assistantWatchContract';
import { invalidateReservationData } from '../../hooks/invalidateAfterWrite';
import { reservationKeys } from '../../hooks/queryKeys';
import ReservationConsentField from '../reservation/ReservationConsentField';
import Button from '../common/Button';
import AssistantWatchResult from './AssistantWatchResult';
import AssistantWatchStop from './AssistantWatchStop';
import AssistantReservationSkeleton from './AssistantReservationSkeleton';

const Editor = lazy(() => import('./AssistantWatchEditor'));

const identity = { memberId: PropTypes.oneOfType([PropTypes.number, PropTypes.string]).isRequired, revision: PropTypes.number.isRequired };
const approval = { ...identity, task: PropTypes.object.isRequired, store: PropTypes.object.isRequired,
    flow: PropTypes.object.isRequired, ready: PropTypes.bool.isRequired, refreshing: PropTypes.bool };

function WatchTerms({ task, criteria, memberId, revision, store, flow, ready, refreshing }) {
    const [form] = Form.useForm();
    const client = useQueryClient();
    const queryKey = reservationKeys.consent(memberId, revision, store.storeId);
    const reading = useIsFetching({ queryKey }) > 0;
    const consent = useCallback(value => flow.send({ type: 'CONSENT', ready: value }), [flow]);
    const action = useWatchAction(memberId, revision, flow);
    const until = watchDeadline(task, criteria);
    const [expired, setExpired] = useState(false);
    useEffect(() => {
        const timer = window.setTimeout(() => {
            consent(false);
            setExpired(true);
        }, Math.max(0, until - Date.now()));
        return () => window.clearTimeout(timer);
    }, [consent, until]);
    if (expired) return <p role="status">확인 시간이 지났어요. 신청 조건을 다시 확인해 주세요.</p>;
    const submit = () => {
        if (refreshing || reading || !ready || !valid(memberId, revision) || !currentTask(task)
            || Date.now() >= until || sent.has(task)) return;
        const notice = client.getQueryState(queryKey);
        const accepted = form.getFieldValue('legalConsent');
        if (notice?.status !== 'success' || notice.fetchStatus !== 'idle' || notice.isInvalidated
            || (notice.data?.enabled !== false && (!notice.data?.enabled || !accepted?.conditionsAccepted
                || !accepted.privacyAccepted || accepted.noticeHash !== notice.data.hash || accepted.version !== notice.data.version))) return;
        const body = watchRequest(task, store, memberId, notice.data.enabled ? accepted : undefined, criteria);
        action.submit({ id: body.id, task, body });
    };
    return <Form form={form} component={false}>
        <p>지금부터 한국 시간 {watchClock(until)}까지 30초마다 확인해요. 빈자리가 있으면 가장 이른 시간에 한 번만 신청해요.</p>
        <p>채팅을 닫아도 계속돼요. 예약금이 생기거나 서버 세션이 끝나면 중지돼요.</p>
        <p>오프라인에서 로그아웃해도 신청될 수 있어요. 로그아웃 전 여기서 중지를 확인해 주세요.</p>
        <ReservationConsentField storeId={store.storeId} noticeInNewTab onReadyChange={consent} />
        <Button variant="primary" size="sm" disabled={refreshing || reading || !ready || sent.has(task)} loading={action.isPending}
            onClick={submit}>예약금 0원일 때 한 번 자동 신청</Button>
        {action.isError && <p role="alert">시작 여부를 확인하지 못했어요. 자동 신청 상태와 내 예약을 확인해 주세요.</p>}
    </Form>;
}
WatchTerms.propTypes = { ...approval, criteria: PropTypes.object.isRequired };

function ReviewedWatch({ criteria, ...props }) {
    const { task, memberId, revision, store } = props;
    const changed = criteria !== task.watch;
    const check = useQuery({
        queryKey: ['assistant', memberId, revision, 'watch-review', task.storePublicId, task.expiresAt, criteria],
        queryFn: ({ signal }) => watchPreview(task, memberId, revision, signal, criteria),
        enabled: changed && valid(memberId, revision) && currentTask(task),
        retry: false, gcTime: 0, staleTime: 0, refetchOnWindowFocus: false, refetchOnReconnect: false,
    });
    if (changed && (check.isPending || check.isFetching)) return <AssistantReservationSkeleton label="신청 조건 확인 중" compact />;
    const latest = changed ? check.data : store;
    if ((changed && check.isError) || latest?.storeId !== store.storeId || latest.name !== store.name
        || (latest.outcome !== 'waiting' && !/^\d\d:\d\d$/.test(latest.outcome))) {
        return <p role="alert">예약금과 신청 조건을 확인할 수 없어요. 조건을 다시 확인해 주세요.</p>;
    }
    return <WatchTerms {...props} criteria={criteria} />;
}
ReviewedWatch.propTypes = WatchTerms.propTypes;

export function WatchApproval({ editing, ...props }) {
    const { task, memberId, revision, store, flow } = props;
    const [selection, setSelection] = useState(null);
    const summary = useRef(null);
    const client = useQueryClient();
    const criteria = selection ?? task.watch;
    useLayoutEffect(() => {
        if (!editing && selection) summary.current?.focus({ preventScroll: true });
    }, [editing, selection]);
    const review = next => {
        if (!valid(memberId, revision) || !currentTask(task)) return;
        // 비동기 폼 검증이 끝날 때 상태기와 선택값을 함께 반영해 이전 조건으로 동의 화면이 열리지 않게 해요.
        flushSync(() => {
            if (!flow.send({ type: 'APPLY' })) return;
            void client.invalidateQueries({ queryKey: reservationKeys.consent(memberId, revision, store.storeId), refetchType: 'none' });
            setSelection(next);
        });
    };
    return <>
        {(editing || selection) && <Activity mode={editing ? 'visible' : 'hidden'}>
            <Suspense fallback={<AssistantReservationSkeleton label="조건 수정 준비 중" compact />}>
                <Editor task={task} criteria={criteria} review={review} />
            </Suspense>
        </Activity>}
        {!editing && <>
            <p role="status" ref={summary} tabIndex={-1}>{criteria.date} · {criteria.from} 이상 {criteria.until} 미만 · {criteria.guests}명 · 예약금 0원</p>
            <Button variant="ghost-sm" size="sm" onClick={() => flow.send({ type: 'EDIT' })}>조건 수정</Button>
            <ReviewedWatch {...props} criteria={criteria} />
            <Button variant="ghost-sm" size="sm" onClick={() => flow.send({ type: 'BACK' })}>돌아가기</Button>
        </>}
    </>;
}
WatchApproval.propTypes = { ...approval, editing: PropTypes.bool.isRequired };

export function WatchStatus({ memberId, revision, onNavigate }) {
    const { data, isError, refetch, flow, snapshot } = useLocalWatch(memberId, revision, true, true);
    const action = useWatchAction(memberId, revision, flow);
    const client = useQueryClient();
    const updated = useRef(null);
    const [dismissed, setDismissed] = useState(null);
    useEffect(() => {
        if (valid(memberId, revision) && ['CONFIRMED', 'PENDING', 'CHECK_RESULT'].includes(data?.state) && updated.current !== data.id) {
            updated.current = data.id;
            void invalidateReservationData(client);
        }
    }, [client, data, memberId, revision]);
    if (!valid(memberId, revision) || snapshot.matches('starting')) return null;
    if (isError && !live(data)) return <p role="alert">자동 신청 상태를 확인하지 못했어요. <Button variant="ghost-sm" size="sm"
        onClick={() => void refetch()}>다시 확인</Button></p>;
    if (!data || data.state === 'IDLE' || dismissed === data.id) return null;
    return <section className="reserve-messenger-ai-booking" aria-label="자동 예약">
        <AssistantWatchResult view={data} stopping={snapshot.matches('stopping')} />
        {data.state === 'WAITING' && <AssistantWatchStop
            disabled={action.isPending || !snapshot.can({ type: 'STOP', id: data.id })}
            onStop={() => action.submit({ id: data.id })} />}
        {(isError || action.isError) && <p role="alert">현재 상태를 확인하지 못했어요. <Button variant="ghost-sm" size="sm"
            onClick={() => { action.reset(); void refetch(); }}>다시 확인</Button></p>}
        <div className="reserve-messenger-ai-preference-actions">
            <Link className="reserve-text-link" to="/my-reservations" onClick={onNavigate}>내 예약 보기</Link>
            {!live(data) && <Button variant="ghost-sm" size="sm" onClick={() => setDismissed(data.id)}>닫기</Button>}
        </div>
    </section>;
}
WatchStatus.propTypes = { ...identity, onNavigate: PropTypes.func.isRequired };
