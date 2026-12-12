import { useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Form } from 'antd';
import PropTypes from 'prop-types';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { assertCurrentSession, currentSession, isCurrentSession } from '../../api/sessionScope';
import { useMessage, useReservations } from '../../hooks';
import { invalidateReservationData } from '../../hooks/invalidateAfterWrite';
import useStoreData from '../../hooks/useStoreData';
import useStoreDetailActions from '../../hooks/useStoreDetailActions';
import paymentService from '../../services/paymentService';
import reservationService from '../../services/reservationService';
import useAuthStore from '../../store/useAuthStore';
import { formatCurrency, formatTime } from '../../utils';
import { readAiReservationReply } from '../../utils/aiBookingDraft';
import { handleApiError, isResponseUnconfirmed } from '../../utils/errorHandler';
import reservationCancellationMessage from '../../utils/reservationCancellation';
import DataState from '../common/DataState';
import AssistantReservationSkeleton from './AssistantReservationSkeleton';
import AdmissionModal from '../reservation/AdmissionModal';
import ReservationChallengeModal from '../reservation/ReservationChallengeModal';
import { ReservationPanel } from '../reservation/StoreReservationPanel';

const DECLINED_TEXT = { UPDATE: '예약 변경을 중단했어요.', CANCEL: '예약 취소를 중단했어요.' };
const canChoose = (reservation, kind) => Number.isSafeInteger(reservation.id) && reservation.id > 0
    && (kind === 'CANCEL' ? ['PENDING', 'CONFIRMED', 'UNCONFIRMED'].includes(reservation.status)
        : ['PENDING', 'CONFIRMED'].includes(reservation.status) && !reservation.depositPaid);
const reservationLabel = reservation => `${reservation.reservationDate} · ${formatTime(reservation.reservationTime)} · ${reservation.guestCount}명`;
const cancellationTerms = quote => [reservationLabel(quote.current), quote.current.status, quote.current.depositPaid,
    quote.refund?.refundAmount, quote.refund?.reason];

function ReservationPicker({ ref, proposal, choose }) {
    const [page, setPage] = useState(0);
    const { reservations, totalPages, loading, error, refetch } = useReservations({ page, size: 10, sort: 'recent', search: proposal.keyword || undefined });
    const choices = reservations.filter(reservation => canChoose(reservation, proposal.kind));
    const [hint, setHint] = useState('');
    useImperativeHandle(ref, () => ({
        reply(question) {
            const selection = /^(\d{1,2})번(?:\s*예약)?[.!]?$/.exec(question);
            const turnPage = /^(다음|이전)\s*페이지[.!]?$/.exec(question);
            if (!selection && !turnPage) return false;
            if (loading || error) return true;
            if (selection) {
                const reservation = choices[Number(selection[1]) - 1];
                if (reservation) choose(reservation);
                else setHint('이 목록에 있는 예약 번호를 말씀해 주세요.');
            } else {
                const next = page + (turnPage[1] === '다음' ? 1 : -1);
                if (next >= 0 && next < totalPages) { setPage(next); setHint(''); }
                else setHint('더 표시할 페이지가 없어요.');
            }
            return true;
        },
    }));
    if (loading) return <AssistantReservationSkeleton label="내 예약을 불러오는 중" />;
    if (error) return <DataState compact state="error" subject="내 예약" error={error} onRetry={refetch} />;
    return <>
        {choices.length ? <ol className="reserve-messenger-ai-reservations">
            {choices.map((reservation, index) => <li key={reservation.id}>
                <strong>{index + 1}번 · {reservation.storeName}</strong><span>{reservationLabel(reservation)}</span>
            </li>)}
        </ol> : <DataState compact state="empty" kind="reservation" title="이 페이지에 선택할 수 있는 예약이 없어요." />}
        {choices.length > 0 && <p>이 목록에서 ‘1번’처럼 답해 주세요.</p>}
        {totalPages > 1 && <p>{page + 1} / {totalPages}쪽 · ‘다음 페이지’나 ‘이전 페이지’로 다른 예약을 볼 수 있어요.</p>}
        {hint && <p role="status">{hint}</p>}
    </>;
}

function AssistantReservationForm({ ref, proposal, selected, user, completed, onBusy }) {
    const [form] = Form.useForm();
    const reservationId = selected.id;
    const { store, loading, error, refetch } = useStoreData(selected.storePublicId, { reservationId });
    const { message } = useMessage();
    const reservationDate = Form.useWatch('reservationDate', form);
    const reservationTime = Form.useWatch('reservationTime', form);
    const actions = useStoreDetailActions({ id: store?.id, store, isLoggedIn: Boolean(user), user, form, message, reservationDate, reservationTime,
        onReservationSuccess: completed, assistantAction: { reservationId, time: proposal.time, guests: proposal.guests, expiresAt: proposal.expiresAt } });
    useEffect(() => { onBusy(actions.reservationSubmitting); }, [actions.reservationSubmitting, onBusy]);
    useImperativeHandle(ref, () => ({
        reply(question) {
            if (readAiReservationReply(question, 'UPDATE') !== 'confirm') return false;
            if (actions.reservationSubmitting) return true;
            if (!actions.editingReservation || actions.editLoadError || loading || !store) {
                message.info('변경할 예약을 확인한 뒤 다시 말씀해 주세요.');
            } else form.submit();
            return true;
        },
    }));
    if (loading) return <AssistantReservationSkeleton label="예약 변경 정보를 불러오는 중" />;
    if (error || !store) return <DataState compact state="error" subject="가게 정보" error={error} onRetry={refetch} />;
    return <>
        <strong>{store.name}</strong>
        <AdmissionModal {...actions.admissionModalProps} />
        {actions.reservationChallengeProps && <ReservationChallengeModal {...actions.reservationChallengeProps} />}
        <ReservationPanel inModal submitInChat store={store} form={form} onFinish={actions.onFinish} paying={actions.reservationSubmitting}
            isEditMode={actions.isEditMode} editingReservation={actions.editingReservation} editLoadError={actions.editLoadError}
            editRetrying={actions.editRetrying} onRetryEditLoad={actions.retryEditLoad} reservationEntry={actions.reservationEntry} />
        {actions.editingReservation && !actions.editLoadError && <p role="status">{actions.reservationSubmitting
            ? '예약을 변경하고 있어요.' : '바꿀 조건을 확인하셨다면 ‘예약 변경해 주세요’라고 답해 주세요.'}</p>}
    </>;
}

function AssistantReservationCancellation({ ref, proposal, selected, user, completed, onBusy }) {
    const { message } = useMessage();
    const queryClient = useQueryClient();
    const revision = useAuthStore(state => state.sessionRevision);
    const pending = useRef(false);
    const [loading, setLoading] = useState(false);
    const quote = useQuery({ queryKey: ['ai-reservation-cancel', user.id, revision, selected.id, proposal.expiresAt], gcTime: 0, retry: false,
        queryFn: async () => {
            const current = await reservationService.getReservation(selected.id);
            if (current.id !== selected.id || current.memberId !== user.id || !canChoose(current, 'CANCEL')) throw new Error('취소할 수 없는 예약이에요.');
            return { current, refund: current.depositPaid ? await paymentService.getRefundPreview(current.id) : null };
        } });
    const approve = async () => {
        if (!quote.data || quote.isFetching || quote.error || proposal.expiresAt <= Date.now() || pending.current) return;
        const { epoch } = currentSession();
        pending.current = true;
        setLoading(true);
        onBusy(true);
        try {
            assertCurrentSession(epoch);
            const { current } = quote.data;
            const latest = await quote.refetch();
            assertCurrentSession(epoch);
            if (latest.error || !latest.data) return;
            const terms = cancellationTerms(latest.data);
            if (cancellationTerms(quote.data).some((value, index) => value !== terms[index])) {
                message.warning('예약이나 환불 조건이 바뀌었어요. 새 내용을 확인해주세요.');
                return;
            }
            if (proposal.expiresAt <= Date.now()) return;
            const result = await reservationService.cancelReservation(current.id);
            assertCurrentSession(epoch);
            completed(reservationCancellationMessage(result));
        } catch (error) {
            if (!isCurrentSession(epoch)) return;
            if (isResponseUnconfirmed(error)) message.warning('취소 결과를 확인하지 못했어요. 내 예약에서 먼저 확인해주세요.');
            else handleApiError(error, message, '예약을 취소하지 못했어요.');
            void quote.refetch();
        } finally {
            pending.current = false;
            setLoading(false);
            onBusy(false);
            void invalidateReservationData(queryClient);
        }
    };
    useImperativeHandle(ref, () => ({
        reply(question) {
            if (readAiReservationReply(question, 'CANCEL') !== 'confirm') return false;
            if (!quote.data || quote.isFetching || quote.error) message.info('예약과 환불 조건을 확인한 뒤 다시 말씀해 주세요.');
            else void approve();
            return true;
        },
    }));
    if (quote.isPending) return <AssistantReservationSkeleton label="예약과 환불 조건을 불러오는 중" />;
    if (quote.error || !quote.data) return <DataState compact state="error" subject="예약과 환불 조건" error={quote.error} onRetry={quote.refetch} />;
    const { current, refund } = quote.data;
    return <>
        <strong>{current.storeName}</strong>
        <p>{reservationLabel(current)}</p>
        <p>{refund ? `${formatCurrency(refund.refundAmount)} 환불 예상 · ${refund.reason}` : '예약을 취소할까요? 취소 후 되돌릴 수 없어요.'}</p>
        <p role="status">{loading ? '예약을 취소하고 있어요.' : '조건을 확인하셨다면 ‘예약 취소해 주세요’라고 답해 주세요.'}</p>
    </>;
}

export default function AssistantReservationConversation({ ref, proposal, completed, onBusy }) {
    const user = useAuthStore(state => state.isLoggedIn ? state.user : null);
    const [selected, setSelected] = useState(null);
    const step = useRef(null);
    const [busy, setBusy] = useState(false);
    const [expired, setExpired] = useState(() => proposal.expiresAt <= Date.now());
    useEffect(() => {
        const timer = window.setTimeout(() => setExpired(true), Math.max(0, proposal.expiresAt - Date.now()));
        return () => window.clearTimeout(timer);
    }, [proposal.expiresAt]);
    const reportBusy = useCallback(value => { setBusy(value); onBusy(value); }, [onBusy]);
    useImperativeHandle(ref, () => ({
        reply(question) {
            if (!user || busy) return false;
            const decision = readAiReservationReply(question, proposal.kind);
            if (decision === 'decline') {
                completed(DECLINED_TEXT[proposal.kind]);
                return true;
            }
            if (expired || proposal.expiresAt <= Date.now()) return Boolean(decision);
            if (selected && /^다른\s*예약(?:\s*선택)?[.!]?$/.test(question)) {
                setSelected(null);
                return true;
            }
            return step.current?.reply(question) ?? false;
        },
    }));
    if (!user) return null;
    if (expired && !busy) return <p role="status">확인 시간이 지났어요. AI 도우미에게 다시 물어봐주세요.</p>;
    return <div className="reserve-messenger-ai-booking">
        {selected && <p>예약을 다시 고르려면 ‘다른 예약’이라고 답해 주세요.</p>}
        {!selected ? <ReservationPicker ref={step} proposal={proposal} choose={setSelected} />
            : proposal.kind === 'CANCEL' ? <AssistantReservationCancellation ref={step} proposal={proposal} selected={selected}
                user={user} completed={completed} onBusy={reportBusy} />
                : <AssistantReservationForm ref={step} proposal={proposal} selected={selected}
                    user={user} completed={completed} onBusy={reportBusy} />}
    </div>;
}

AssistantReservationConversation.propTypes = {
    proposal: PropTypes.object.isRequired, completed: PropTypes.func.isRequired, onBusy: PropTypes.func.isRequired,
};
