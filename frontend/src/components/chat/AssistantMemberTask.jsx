import { lazy, Suspense, useLayoutEffect, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import { Link, useLocation } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { currentSession, isCurrentSession } from '../../api/sessionScope';
import { reservationKeys } from '../../hooks/queryKeys';
import useMessage from '../../hooks/useMessage';
import useStoreData from '../../hooks/useStoreData';
import reservationService from '../../services/reservationService';
import waitingService from '../../services/waitingService';
import useAuthStore from '../../store/useAuthStore';
import { formatTime } from '../../utils';
import { isResponseUnconfirmed } from '../../utils/errorHandler';
import { currentAiStorePublicId, storeDetailPath } from '../../utils/storePublicAddress';
import AnimatedContent from '../common/AnimatedContent';
import Button from '../common/Button';
import DataState from '../common/DataState';
import ReservationHistoryDeleteButton from '../reservation/ReservationHistoryDeleteButton';
import WaitingJoin from '../waiting/WaitingJoin';
import { changeMemberRow, eligibleMemberRow, memberSessionCurrent, memberTaskCurrent } from './assistantMemberActions';
import AssistantMemberPayment from './AssistantMemberPayment';
import AssistantReservationSkeleton from './AssistantReservationSkeleton';

const AssistantMemberProfile = lazy(() => import('./AssistantMemberProfile'));
const AssistantMemberReview = lazy(() => import('./AssistantMemberReview'));

function JoinWaiting({ storePublicId, onNavigate }) {
    const location = useLocation();
    const here = currentAiStorePublicId(location.pathname) === storePublicId;
    const { store, loading, error, refetch } = useStoreData(here ? storePublicId : null);
    if (!here) return <Link to={storeDetailPath({ publicId: storePublicId }) || '/stores'}
        className="reserve-text-link" onClick={onNavigate}>가게에서 웨이팅 확인하기</Link>;
    if (loading) return <AssistantReservationSkeleton compact label="웨이팅 접수 확인 중" />;
    if (error || !store) return <DataState compact state="error" subject="가게 정보" error={error} onRetry={refetch} />;
    return <>
        <strong>{store.name}</strong>
        {store.waitingIntakeMode && store.waitingIntakeMode !== 'OFF' ? <WaitingJoin store={store} />
            : <p role="status">지금은 웨이팅을 받지 않아요.</p>}
    </>;
}

const description = item => item.entry
    ? [item.entry.businessDate, item.entry.entryNumber + '번', item.entry.partySize + '명'].join(' · ')
    : [item.reservationDate, formatTime(item.reservationTime), item.guestCount + '명'].join(' · ');

function useMemberAction(scope) {
    const { kind, memberId, revision } = scope;
    const waiting = kind === 'cancelWaiting';
    const client = useQueryClient();
    const { message, confirm } = useMessage();
    const operation = useRef(null);
    const unknown = '처리 결과를 확인하지 못했어요. 내 예약에서 상태를 확인해 주세요.';
    const mutationKey = ['assistant', memberId, revision, kind];
    useLayoutEffect(() => () => {
        operation.current?.controller.abort();
        operation.current?.modal?.destroy();
        operation.current = null;
    }, []);

    const change = useMutation({
        mutationKey, gcTime: 0, retry: false, networkMode: 'always',
        mutationFn: ({ item, controller, current }) => changeMemberRow(scope, item, controller.signal, current),
    });

    const select = item => {
        if (operation.current || !memberTaskCurrent(scope) || !eligibleMemberRow(scope, item)) return;
        const { epoch } = currentSession();
        const request = { controller: new AbortController(), sent: false };
        const current = () => operation.current === request && !request.controller.signal.aborted
            && isCurrentSession(epoch) && memberTaskCurrent(scope);
        const close = () => {
            request.controller.abort();
            if (operation.current === request) operation.current = null;
        };
        operation.current = request;
        request.modal = confirm({
            title: waiting ? item.entry.entryNumber + '번 웨이팅을 취소할까요?' : '예약 내역을 삭제할까요?',
            content: <><p>{item.storeName} · {description(item)}</p>
                <p>{waiting ? '취소하면 다시 접수해야 해요.' : '이 예약을 목록에서 삭제해요. 되돌릴 수 없어요.'}</p></>,
            okText: waiting ? '웨이팅 취소' : '삭제', cancelText: '돌아가기', okButtonProps: { danger: true },
            onCancel: close, afterClose: close,
            onOk: async () => {
                if (!current() || request.sent || client.isMutating({ mutationKey })) return;
                request.sent = true;
                try {
                    const result = await change.mutateAsync({ item, current, controller: request.controller });
                    if (!current()) return;
                    if (result === 'done') message.success(waiting ? '웨이팅을 취소했어요.' : '예약 내역을 삭제했어요.');
                    else message.warning(result === 'changed' ? '정보가 바뀌었어요. 다시 선택해 주세요.' : unknown);
                } catch (error) {
                    if (current() && !error?.isStaleSession) {
                        if (isResponseUnconfirmed(error)) message.warning(unknown);
                        else message.error('처리하지 못했어요. 내 예약에서 상태를 확인해 주세요.');
                    }
                } finally {
                    if (isCurrentSession(epoch) && memberSessionCurrent(scope)) {
                        const id = waiting ? item.entry.id : item.id;
                        const keys = [waiting ? ['waiting', revision] : reservationKeys.my(),
                            ['unified-search', 'personal', memberId, revision],
                            ['search-handoff', memberId, revision, waiting ? 'waiting' : 'reservation', id]];
                        keys.forEach(queryKey => { void client.invalidateQueries({ queryKey }); });
                    }
                    close();
                }
            },
        });
    };
    return { select, pending: change.isPending };
}

function MemberRows({ scope }) {
    const { memberId, revision, kind, onNavigate } = scope;
    const [page, setPage] = useState(0);
    const [paymentId, setPaymentId] = useState(null);
    const [choice, setChoice] = useState(null);
    const reviewOpener = useRef(null);
    const openReview = (event, item, operation) => {
        reviewOpener.current = event.currentTarget;
        setChoice({ item, operation });
    };
    useLayoutEffect(() => {
        if (choice || !reviewOpener.current) return;
        reviewOpener.current.focus({ preventScroll: true });
        reviewOpener.current = null;
    }, [choice]);
    const { select, pending } = useMemberAction(scope);
    const waiting = kind === 'cancelWaiting';
    const params = { page, size: 10, sort: 'recent', ...(kind === 'review' ? { status: 'COMPLETED' } : {}) };
    const filter = { keyword: '', status: 'ALL', sort: 'recent' };
    const query = useQuery({
        queryKey: waiting ? ['waiting', revision, 'my', memberId, page, filter]
            : [...reservationKeys.myPage(params), revision + ':' + memberId],
        queryFn: ({ signal }) => {
            if (!memberTaskCurrent(scope)) throw new Error('확인 시간이 지났어요.');
            return waiting ? waitingService.getMine(page, signal, filter) : reservationService.getMyReservations(params, signal);
        },
        retry: false, gcTime: 0, staleTime: 0, refetchOnReconnect: false,
    });
    const subject = waiting ? '내 웨이팅' : '내 예약';
    const editor = choice && <Suspense fallback={<AssistantReservationSkeleton compact label="리뷰 준비 중" />}>
        <AssistantMemberReview scope={scope} choice={choice} onBack={() => setChoice(null)} />
    </Suspense>;
    if (query.isPending) return editor ?? <AssistantReservationSkeleton compact label={subject + ' 확인 중'} />;
    const rows = query.data?.content;
    if (query.error || !Array.isArray(rows)) return editor ?? <DataState compact state="error" subject={subject} error={query.error} onRetry={query.refetch} />;
    const choices = rows.filter(row => eligibleMemberRow(scope, row));
    const next = page + 1 < (query.data.page?.totalPages ?? query.data.totalPages);
    const move = number => { setPaymentId(null); setPage(number); };
    const list = <>
        {choices.length ? <ul className="reserve-messenger-ai-reservations">{choices.map(item => {
            const id = waiting ? item.entry.id : item.id;
            return <li key={id}>
                <strong>{item.storeName}</strong><span>{description(item)}</span>
                <div className="reserve-messenger-ai-preference-actions">
                    {waiting && <Button variant="ghost-sm-danger" disabled={pending} onClick={() => select(item)}>웨이팅 취소</Button>}
                    {kind === 'history' && <ReservationHistoryDeleteButton disabled={pending} onClick={() => select(item)} />}
                    {kind === 'review' && <>
                        {scope.task.operation !== 'delete' && <Button variant="ghost-sm-primary"
                            onClick={event => openReview(event, item, item.reviewId ? 'edit' : 'create')}>
                            {item.reviewId ? '대화에서 수정' : '대화에서 작성'}
                        </Button>}
                        {item.reviewId && scope.task.operation !== 'edit' && <Button variant="ghost-sm-danger"
                            onClick={event => openReview(event, item, 'delete')}>리뷰 삭제</Button>}
                        <Link className="reserve-text-link" to={storeDetailPath({ publicId: item.storePublicId })}
                            state={item.reviewId ? { openReviewId: item.reviewId } : { openWrite: true, reviewReservationId: id }}
                            onClick={onNavigate}>{item.reviewId ? '리뷰 보기' : '리뷰 작성'}</Link>
                    </>}
                    {kind === 'payment' && <Button variant="ghost-sm-primary" aria-expanded={paymentId === id}
                        onClick={() => setPaymentId(paymentId === id ? null : id)}>{paymentId === id ? '접기' : '결제 정보 보기'}</Button>}
                </div>
                {kind === 'payment' && paymentId === id && <AssistantMemberPayment row={item} scope={scope} />}
            </li>;
        })}</ul> : <DataState compact state="empty" kind="reservation" title="이 페이지에 선택할 수 있는 내역이 없어요." />}
        {(page > 0 || next) && <div className="reserve-messenger-ai-preference-actions">
            {page > 0 && <Button variant="ghost-sm" disabled={pending} onClick={() => move(page - 1)}>이전</Button>}
            {next && <Button variant="ghost-sm" disabled={pending} onClick={() => move(page + 1)}>다음</Button>}
        </div>}
    </>;
    if (kind !== 'review') return list;
    // 편집 중에도 목록의 실행 버튼을 유지하고 목록으로 돌아올 때만 전환한다.
    return <>
        {editor}
        <AnimatedContent hidden={!!choice} ready={!choice} direction="left" motionKey={choice ? 'editor' : 'list'}>
            <div className="reserve-messenger-ai-booking">{list}</div>
        </AnimatedContent>
    </>;
}

export default function AssistantMemberTask(scope) {
    const { kind, memberId, revision, task, onNavigate } = scope;
    const allowed = useAuthStore(auth => memberTaskCurrent(scope, auth));
    if (!allowed) return <p role="status">확인 시간이 지났어요. 다시 요청해 주세요.</p>;
    const taskKey = [kind, memberId, revision, task.expiresAt].join(':');
    if (kind === 'profile') return <div className="reserve-messenger-ai-booking sentry-block">
        <Suspense fallback={<AssistantReservationSkeleton compact label="프로필 준비 중" />}>
            <AssistantMemberProfile key={taskKey} scope={scope} />
        </Suspense>
        <Link className="reserve-text-link" to="/profile" onClick={onNavigate}>내 프로필 보기</Link>
    </div>;
    const waiting = kind === 'cancelWaiting';
    return <div className="reserve-messenger-ai-booking sentry-block">
        {kind === 'joinWaiting' ? <JoinWaiting storePublicId={scope.storePublicId} onNavigate={onNavigate} />
            : <MemberRows key={taskKey} scope={scope} />}
        {kind !== 'joinWaiting' && <Link className="reserve-text-link" to={waiting ? '/my-reservations?tab=waiting' : '/my-reservations'} onClick={onNavigate}>
            {waiting ? '내 웨이팅에서 보기' : '내 예약에서 보기'}
        </Link>}
    </div>;
}

AssistantMemberTask.propTypes = {
    kind: PropTypes.oneOf(['joinWaiting', 'cancelWaiting', 'history', 'payment', 'review', 'profile']).isRequired,
    task: PropTypes.object.isRequired,
    memberId: PropTypes.number.isRequired,
    revision: PropTypes.number.isRequired,
    storePublicId: PropTypes.string,
    onNavigate: PropTypes.func,
};
