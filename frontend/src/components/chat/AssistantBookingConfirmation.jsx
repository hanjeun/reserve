import { useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import { Form, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { currentSession, isCurrentSession } from '../../api/sessionScope';
import { reservationKeys } from '../../hooks/queryKeys';
import useMessage from '../../hooks/useMessage';
import useStoreData from '../../hooks/useStoreData';
import useStoreDetailActions from '../../hooks/useStoreDetailActions';
import reservationService from '../../services/reservationService';
import useAuthStore from '../../store/useAuthStore';
import { formatCurrency } from '../../utils';
import { readAiBookingDraft, readAiReservationReply } from '../../utils/aiBookingDraft';
import DataState from '../common/DataState';
import AssistantReservationSkeleton from './AssistantReservationSkeleton';
import AdmissionModal from '../reservation/AdmissionModal';
import ReservationChallengeModal from '../reservation/ReservationChallengeModal';
import ReservationConsentField from '../reservation/ReservationConsentField';
import ReservationEntryNotice from '../reservation/ReservationEntryNotice';

const hasAvailableSlot = (slots, draft) => slots?.some(slot => slot?.time === draft.time && slot.available === true
    && (slot.remainingCapacity == null || Number.isInteger(slot.remainingCapacity) && slot.remainingCapacity >= draft.guests));

export default function AssistantBookingConfirmation({ ref, draft, completed, onBusy }) {
    const user = useAuthStore(state => state.isLoggedIn ? state.user : null);
    const [form] = Form.useForm();
    const formId = useId();
    const [expired, setExpired] = useState(() => !readAiBookingDraft(draft));
    const [consentReady, setConsentReady] = useState(false);
    const [replyBeforeConsent, setReplyBeforeConsent] = useState(false);
    const [checkingSlot, setCheckingSlot] = useState(false);
    const checking = useRef(null);
    const { message } = useMessage();
    const { store, loading, error, refetch } = useStoreData(draft.storePublicId);
    const zeroDepositOnly = draft.zeroDepositOnly === true;
    const depositBlocked = zeroDepositOnly && store?.noShowDeposit !== 0;
    const reservationDate = dayjs(draft.date);
    const { onFinish, reservationSubmitting, reservationEntry, admissionModalProps, reservationChallengeProps, assistantTargetError } = useStoreDetailActions({
        id: store?.id, store, form, message, user, isLoggedIn: Boolean(user), reservationDate, reservationTime: draft.time,
        onReservationSuccess: completed, assistantAction: { reservationId: null, expiresAt: draft.expiresAt, zeroDepositOnly },
    });
    const createAvailable = Boolean(user?.id && store?.id && !assistantTargetError && !depositBlocked
        && store.reservationEnabled !== false && store.bookingType !== 'DAY');
    const slots = useQuery({
        queryKey: reservationKeys.availability(store?.id, draft.date), enabled: createAvailable && !expired, retry: false, staleTime: 0,
        queryFn: async ({ signal }) => {
            const result = await reservationService.getAvailability(store.id, draft.date, signal);
            if (!Array.isArray(result)) throw new Error('Invalid availability results');
            return result;
        },
    });
    useEffect(() => {
        const timer = window.setTimeout(() => setExpired(true), Math.max(0, draft.expiresAt - Date.now()));
        return () => window.clearTimeout(timer);
    }, [draft.expiresAt]);
    useLayoutEffect(() => () => { checking.current = null; }, [draft.expiresAt, draft.date, draft.time, draft.guests,
        zeroDepositOnly, store?.id, user?.id]);
    const busy = reservationSubmitting || checkingSlot;
    useEffect(() => { onBusy(busy); }, [busy, onBusy]);

    const hasSpace = createAvailable && hasAvailableSlot(slots.data, draft)
        && (store.maxCapacityPerSlot <= 0 || store.maxCapacityPerSlot == null || store.maxCapacityPerSlot >= draft.guests);
    const canSubmit = user && consentReady && hasSpace && !slots.isFetching && !slots.isError && !loading && !error;
    useImperativeHandle(ref, () => ({
        reply(question) {
            const decision = readAiReservationReply(question, 'CREATE');
            if (!decision) return false;
            if (busy) return true;
            if (decision === 'decline') completed('예약 신청을 중단했어요.');
            else if (!readAiBookingDraft(draft)) setExpired(true);
            else if (decision !== 'confirm') message.info('신청하려면 ‘예약 신청해 주세요’라고 답해 주세요.');
            else if (canSubmit) form.submit();
            else if (!consentReady) setReplyBeforeConsent(true);
            else message.info('예약 조건을 확인한 뒤 다시 말씀해 주세요.');
            return true;
        },
    }));

    if (expired && !reservationSubmitting) return <p role="status">확인 시간이 지났어요. AI 도우미에게 다시 물어봐주세요.</p>;
    if (loading) return <AssistantReservationSkeleton label="가게 정보를 불러오는 중" />;
    if (error || !store) return <DataState compact state="error" subject="가게 정보" error={error} onRetry={refetch} />;
    if (assistantTargetError) return <p role="status">{assistantTargetError}</p>;
    if (depositBlocked) return <p role="status">예약금이 없는 조건을 확인할 수 없어 신청하지 않았어요.</p>;
    const submit = async values => {
        if (!readAiBookingDraft(draft)) { setExpired(true); return; }
        if (!canSubmit || busy || checking.current) return;
        const request = currentSession();
        checking.current = request;
        setCheckingSlot(true);
        try {
            const latest = await slots.refetch({ cancelRefetch: false });
            if (checking.current !== request || !isCurrentSession(request.epoch) || latest.error) return;
            if (!readAiBookingDraft(draft)) { setExpired(true); return; }
            if (!hasAvailableSlot(latest.data, draft)) return;
            await onFinish({ ...values, reservationDate, reservationTime: draft.time, guestCount: draft.guests });
        } finally {
            if (checking.current === request) {
                checking.current = null;
                setCheckingSlot(false);
            }
        }
    };
    return <div className="reserve-messenger-ai-booking">
        <strong>{store.name}</strong>
        <p>{draft.date} · {draft.time} · {draft.guests}명</p>
        {Number(store.noShowDeposit) > 0 && <Typography.Text type="secondary">
            예약금 {formatCurrency(store.noShowDeposit)} · 신청 후 내 예약에서 결제
        </Typography.Text>}
        <AdmissionModal {...admissionModalProps} />
        {reservationChallengeProps && <ReservationChallengeModal {...reservationChallengeProps} />}
        {slots.isError ? <DataState compact state="error" subject="예약 가능 시간" error={slots.error} onRetry={slots.refetch} />
            : createAvailable && slots.isPending ? <AssistantReservationSkeleton label="예약 가능 시간을 불러오는 중" compact />
                : !hasSpace && !reservationSubmitting ? <p role="status">예약 조건이 바뀌었어요. AI 도우미에게 다시 물어봐주세요.</p>
                    : <Form component={false} form={form} name={formId} requiredMark={false} onFinish={submit}>
                        <ReservationConsentField storeId={store.id} noticeInNewTab onReadyChange={setConsentReady} />
                        {reservationEntry && <ReservationEntryNotice expiresAt={reservationEntry.expiresAt} />}
                        <p role="status">{reservationSubmitting ? '예약을 신청하고 있어요.'
                            : checkingSlot ? '예약 가능한 시간과 인원을 다시 확인하고 있어요.'
                            : replyBeforeConsent && !consentReady ? '예약 안내와 필수 동의를 먼저 확인해 주세요.'
                                : '조건을 확인하셨다면 ‘예약 신청해 주세요’라고 답해 주세요.'}</p>
                    </Form>}
    </div>;
}

AssistantBookingConfirmation.propTypes = {
    draft: PropTypes.object.isRequired, completed: PropTypes.func.isRequired, onBusy: PropTypes.func.isRequired,
};
