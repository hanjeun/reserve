import { useEffect, useRef, useState } from 'react';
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
import { handleApiError, isResponseUnconfirmed } from '../../utils/errorHandler';
import reservationCancellationMessage from '../../utils/reservationCancellation';
import Button from '../common/Button';
import DataState from '../common/DataState';
import FormModal from '../common/FormModal';
import LoadingStatus from '../common/LoadingStatus';
import ModalActions from '../common/ModalActions';
import AdmissionModal from '../reservation/AdmissionModal';
import ReservationChallengeModal from '../reservation/ReservationChallengeModal';
import { ReservationPanel } from '../reservation/StoreReservationPanel';

const TITLES = { UPDATE: '예약 변경', CANCEL: '예약 취소' };
const canChoose = (reservation, kind) => Number.isSafeInteger(reservation.id) && reservation.id > 0
    && (kind === 'CANCEL' ? ['PENDING', 'CONFIRMED', 'UNCONFIRMED'].includes(reservation.status)
        : ['PENDING', 'CONFIRMED'].includes(reservation.status) && !reservation.depositPaid);
const reservationLabel = reservation => `${reservation.reservationDate} · ${formatTime(reservation.reservationTime)} · ${reservation.guestCount}명`;
const cancellationTerms = quote => [reservationLabel(quote.current), quote.current.status, quote.current.depositPaid,
    quote.refund?.refundAmount, quote.refund?.reason];

function ReservationPicker({ proposal, choose }) {
    const [page, setPage] = useState(0);
    const { reservations, totalPages, loading, error, refetch } = useReservations({ page, size: 10, sort: 'recent', search: proposal.keyword || undefined });
    const choices = reservations.filter(reservation => canChoose(reservation, proposal.kind));
    if (loading) return <LoadingStatus />;
    if (error) return <DataState compact state="error" subject="내 예약" error={error} onRetry={refetch} />;
    return <>
        {choices.length ? <ul className="reserve-messenger-ai-reservations reserve-ai-reservation-picker">
            {choices.map(reservation => <li key={reservation.id}>
                <Button variant="outline" block onClick={() => choose(reservation)}>
                    <strong>{reservation.storeName}</strong><span>{reservationLabel(reservation)}</span>
                </Button>
            </li>)}
        </ul> : <DataState compact state="empty" kind="reservation" title="이 페이지에 선택할 수 있는 예약이 없어요." />}
        {totalPages > 1 && <div className="reserve-modal-actions">
            <Button variant="ghost-sm" disabled={page === 0} onClick={() => setPage(value => value - 1)}>이전</Button>
            <span>{page + 1} / {totalPages}</span>
            <Button variant="ghost-sm" disabled={page + 1 >= totalPages} onClick={() => setPage(value => value + 1)}>다음</Button>
        </div>}
    </>;
}

function AssistantReservationForm({ proposal, selected, user, expired, completed, onBusy }) {
    const [form] = Form.useForm();
    const reservationId = selected.id;
    const { store, loading, error, refetch } = useStoreData(selected.storePublicId, { reservationId });
    const { message } = useMessage();
    const reservationDate = Form.useWatch('reservationDate', form);
    const reservationTime = Form.useWatch('reservationTime', form);
    const actions = useStoreDetailActions({ id: store?.id, store, isLoggedIn: Boolean(user), user, form, message, reservationDate, reservationTime,
        onReservationSuccess: completed, assistantAction: { reservationId, time: proposal.time, guests: proposal.guests, expiresAt: proposal.expiresAt } });
    useEffect(() => { onBusy(actions.reservationSubmitting); }, [actions.reservationSubmitting, onBusy]);
    if (loading) return <LoadingStatus />;
    if (error || !store) return <DataState compact state="error" subject="가게 정보" error={error} onRetry={refetch} />;
    return <>
        <strong>{store.name}</strong>
        <AdmissionModal {...actions.admissionModalProps} />
        {actions.reservationChallengeProps && <ReservationChallengeModal {...actions.reservationChallengeProps} />}
        <ReservationPanel inModal store={store} form={form} onFinish={actions.onFinish} paying={actions.reservationSubmitting}
            isEditMode={actions.isEditMode} editingReservation={actions.editingReservation} editLoadError={actions.editLoadError}
            editRetrying={actions.editRetrying} onRetryEditLoad={actions.retryEditLoad} reservationEntry={actions.reservationEntry}
            submitDisabled={expired} />
    </>;
}

function AssistantReservationCancellation({ proposal, selected, user, expired, completed, onBusy, close }) {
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
        if (!quote.data || expired || proposal.expiresAt <= Date.now() || pending.current) return;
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
    if (quote.isPending) return <LoadingStatus />;
    if (quote.error || !quote.data) return <DataState compact state="error" subject="예약과 환불 조건" error={quote.error} onRetry={quote.refetch} />;
    const { current, refund } = quote.data;
    return <>
        <strong>{current.storeName}</strong>
        <p>{reservationLabel(current)}</p>
        <p>{refund ? `${formatCurrency(refund.refundAmount)} 환불 예상 · ${refund.reason}` : '예약을 취소할까요? 취소 후 되돌릴 수 없어요.'}</p>
        <ModalActions onCancel={close} onConfirm={approve} cancelText="닫기" confirmText="예약 취소하기"
            loading={loading} disabled={expired || quote.isFetching} cancelDisabled={loading} />
    </>;
}

export default function AssistantReservationDialog({ proposal, open, onClose, afterClose, completed }) {
    const user = useAuthStore(state => state.isLoggedIn ? state.user : null);
    const [selected, setSelected] = useState(null);
    const [busy, setBusy] = useState(false);
    const [expired, setExpired] = useState(() => proposal.expiresAt <= Date.now());
    useEffect(() => {
        const timer = window.setTimeout(() => setExpired(true), Math.max(0, proposal.expiresAt - Date.now()));
        return () => window.clearTimeout(timer);
    }, [proposal.expiresAt]);
    const choose = !selected;
    return <FormModal title={TITLES[proposal.kind]} open={open && Boolean(user)} onClose={onClose} afterClose={afterClose}
        submitting={busy} footer={null} scrollResetKey={selected?.id}>
        {expired && <p role="status">확인 시간이 지났어요. AI 도우미에게 다시 물어봐주세요.</p>}
        {selected && <Button variant="ghost-sm" disabled={busy} onClick={() => setSelected(null)}>다른 예약 선택</Button>}
        {user && (choose ? !expired && <ReservationPicker proposal={proposal} choose={setSelected} />
            : proposal.kind === 'CANCEL' ? <AssistantReservationCancellation proposal={proposal} selected={selected}
                user={user} expired={expired} completed={completed} onBusy={setBusy} close={onClose} />
                : <AssistantReservationForm key={selected.id} proposal={proposal} selected={selected}
                    user={user} expired={expired} completed={completed} onBusy={setBusy} />)}
    </FormModal>;
}

AssistantReservationDialog.propTypes = { proposal: PropTypes.object.isRequired, open: PropTypes.bool.isRequired,
    onClose: PropTypes.func.isRequired, afterClose: PropTypes.func.isRequired, completed: PropTypes.func.isRequired };
