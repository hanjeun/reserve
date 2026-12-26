import { useState } from 'react';
import PropTypes from 'prop-types';
import { BOOKING_DEADLINE_OPTIONS, RESERVATION_SLOT_OPTIONS } from '../../constants/categories';
import useAuthStore from '../../store/useAuthStore';
import { prepareStoreTransfer, storeFieldLabels, storePreview } from '../../utils/assistantStoreTransfer';
import Button from '../common/Button';
import FormInput from '../common/FormInput';
import FormSelect from '../common/FormSelect';
import TextLink from '../common/TextLink';
import { validBusinessTask } from './assistantBusinessRead';

const options = [
    { value: 'approval', label: '예약 승인 방식' },
    ...['maxCapacityPerSlot', 'reservationSlotMinutes', 'bookingDeadlineHours'].map(value => ({ value, label: storeFieldLabels[value] })),
];

export default function AssistantPolicyTransfer({ scope, store, refreshing, onNavigate, children }) {
    const { task } = scope;
    const [input, setInput] = useState({ field: task.policyField || 'approval' });
    const [review, setReview] = useState(null);
    const [error, setError] = useState('');
    if (typeof task.approvalEnabled === 'boolean') return children;
    if (store.status !== 'ACTIVE' || !store.reservationEnabled) return <p>가게 수정 화면에서 예약 접수 설정을 확인해 주세요.</p>;
    const available = options.filter(row => row.value !== 'reservationSlotMinutes' || store.bookingType === 'SLOT');
    if (!available.some(row => row.value === input.field)) return <p>시간 단위 예약만 간격을 바꿀 수 있어요.</p>;
    const update = value => { setInput(value); setError(''); setReview(null); };
    const preview = () => {
        if (refreshing || !validBusinessTask(scope)) return;
        const next = storePreview(store, input);
        if (next.error) setError(next.error);
        else if (next.before === next.after) setError('이미 같은 설정이에요.');
        else setReview({ preview: next, token: crypto.randomUUID() });
    };
    const transfer = event => {
        if (event.defaultPrevented) return;
        const current = storePreview(store, input);
        if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || refreshing
            || current.error || current.type !== review.preview.type || current.before !== review.preview.before
            || !prepareStoreTransfer({ scope, input, store, ...review }, useAuthStore.getState())) {
            event.preventDefault();
            setError('가게와 요청을 다시 확인해 주세요.');
            return;
        }
        onNavigate(event);
    };
    if (review) return <>
        <p>{store.label} · {review.preview.label}</p>
        <p>{review.preview.before} → {review.preview.after}</p>
        <p>가게 수정 화면에서 기존 예약과 운영 조건을 확인한 뒤 직접 저장해 주세요.</p>
        {error && <p role="alert">{error}</p>}
        <TextLink tone="accent" to={'/store/' + store.id + '/edit'} state={{ assistantStoreEntry: review.token }} onClick={transfer}>
            확인하고 수정 화면에 입력
        </TextLink>
        <Button variant="ghost-sm" size="sm" onClick={() => update(input)}>다시 작성</Button>
    </>;
    return <>
        {!task.policyField && <FormSelect aria-label="관리할 예약 정책" options={available}
            value={input.field} onChange={field => update({ field })} />}
        {input.field === 'approval' ? children : <>
            {input.field === 'maxCapacityPerSlot'
                ? <FormInput type="number" min={1} max={999} precision={0} inputMode="numeric" suffix="명"
                    aria-label="최대 예약 인원" placeholder="최대 예약 인원" value={input.value ?? null}
                    onChange={value => update({ ...input, value })} />
                : <FormSelect options={input.field === 'reservationSlotMinutes' ? RESERVATION_SLOT_OPTIONS : BOOKING_DEADLINE_OPTIONS}
                    aria-label={storeFieldLabels[input.field]} placeholder={storeFieldLabels[input.field]} value={input.value}
                    onChange={value => update({ ...input, value })} />}
            {error && <p role="alert">{error}</p>}
            <Button variant="secondary" size="sm" disabled={refreshing || input.value == null} onClick={preview}>변경 내용 확인</Button>
        </>}
    </>;
}
AssistantPolicyTransfer.propTypes = {
    scope: PropTypes.object.isRequired, store: PropTypes.object.isRequired,
    refreshing: PropTypes.bool, onNavigate: PropTypes.func.isRequired, children: PropTypes.node,
};
