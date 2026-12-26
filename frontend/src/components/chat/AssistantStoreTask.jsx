import { useLayoutEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Checkbox } from 'antd';
import dayjs from 'dayjs';
import PropTypes from 'prop-types';
import { SERVICE_DOMAIN_OPTIONS } from '../../constants/categories';
import { storeKeys } from '../../hooks/queryKeys';
import storeService from '../../services/storeService';
import useAuthStore from '../../store/useAuthStore';
import { prepareStoreTransfer, storeFieldLabels, storePreview, weekdayNames } from '../../utils/assistantStoreTransfer';
import Button from '../common/Button';
import DataState from '../common/DataState';
import FormDatePicker from '../common/FormDatePicker';
import FormInput from '../common/FormInput';
import { FormField } from '../common/FormModal';
import FormSelect from '../common/FormSelect';
import FormTextArea from '../common/FormTextArea';
import FormTimePicker from '../common/FormTimePicker';
import SegmentedControl from '../common/SegmentedControl';
import TextLink from '../common/TextLink';
import AssistantBusinessTask from './AssistantBusinessTask';
import AssistantReservationSkeleton from './AssistantReservationSkeleton';
import { businessStore, storeLines } from './assistantBusinessRead';
import { assistantOwnedStores, matchesStoreTask as matches } from './assistantOwnedStores';

const choices = {
    register: ['registration'],
    stores: ['name', 'description'],
    hours: ['times', 'breakTimes', 'closedDays', 'closedDates'],
};
const days = weekdayNames.map((label, index) => ({ label, value: index + 1 }));
const entry = field => ({ field, value: field === 'closedDays' || field === 'times' || field === 'breakTimes' ? [] : '' });

function StoreFields({ input, update, error }) {
    const { field, value, remove } = input;
    const label = storeFieldLabels[field];
    if (field === 'name' || field === 'registration') return <>
        <FormField label="가게 이름" error={error}>
            <FormInput maxLength={50} value={value} onChange={event => update({ value: event.target.value })} />
        </FormField>
        {field === 'registration' && <>
            <FormField label="서비스 분야">
                <FormSelect options={SERVICE_DOMAIN_OPTIONS} placeholder="등록 화면에서 선택" value={input.serviceDomain}
                    onChange={serviceDomain => update({ serviceDomain })} allowClear />
            </FormField>
            <FormField label="업종">
                <FormInput placeholder="예시 · 도예" maxLength={30} value={input.category || ''}
                    onChange={event => update({ category: event.target.value })} />
            </FormField>
        </>}
    </>;
    if (field === 'description') return <FormField label={label} error={error}>
        <FormTextArea rows={3} maxLength={500} showCount value={value} onChange={event => update({ value: event.target.value })} />
    </FormField>;
    const pause = field === 'breakTimes';
    return <>
        {field !== 'times' && <SegmentedControl aria-label={label + ' 변경 방식'} value={remove ? 'remove' : 'set'}
            options={[{ label: pause ? '설정' : '추가', value: 'set' }, { label: '해제', value: 'remove' }]}
            onChange={mode => update({ remove: mode === 'remove' })} />}
        <FormField error={error}>
            {field === 'closedDays' ? <Checkbox.Group role="group" aria-label={label} className="reserve-weekday-group"
                value={value} options={days} onChange={next => update({ value: next })} />
                : field === 'closedDates' ? <FormDatePicker aria-label={label} placeholder="날짜 선택"
                    value={value ? dayjs(value) : null} disabledDate={date => date?.isBefore(dayjs().startOf('day'))}
                    onChange={next => update({ value: next?.format('YYYY-MM-DD') ?? '' })} />
                    : pause && remove ? <p>브레이크 타임을 해제하는 내용으로 준비해요.</p>
                        : <FormTimePicker.RangePicker aria-label={label} placeholder={['시작 시간', '종료 시간']}
                            value={value?.length === 2 ? value.map(time => dayjs('2000-01-01T' + time + ':00')) : null}
                            onChange={next => update({ value: next?.map(time => time.format('HH:mm')) ?? [] })} />}
        </FormField>
    </>;
}
StoreFields.propTypes = { input: PropTypes.object.isRequired, update: PropTypes.func.isRequired, error: PropTypes.string };

function StoreDraft({ scope, store, onNavigate }) {
    const { task } = scope;
    const fields = choices[task.kind];
    const [input, setInput] = useState(() => {
        const initial = task.storeDraft;
        const field = fields.includes(initial?.field) ? initial.field : fields[0];
        return { ...entry(field), ...(initial?.field === field && initial) };
    });
    const [review, setReview] = useState();
    const [error, setError] = useState('');
    const [checking, setChecking] = useState(false);
    const request = useRef(null);
    useLayoutEffect(() => () => { request.current = null; }, []);
    const update = patch => {
        request.current = null;
        setChecking(false);
        setReview(undefined);
        setError('');
        setInput(patch.field ? entry(patch.field) : { ...input, ...patch });
    };
    const preview = async () => {
        if (!matches(scope) || request.current) return;
        const attempt = {};
        request.current = attempt;
        setChecking(true);
        setError('');
        try {
            const source = store ? await storeService.getStoreForEdit(store.id) : null;
            if (request.current !== attempt || !matches(scope)) return;
            if (store) {
                const current = businessStore(source, scope.memberId);
                if (current?.id !== store.id || current.publicId !== store.publicId || current.name !== store.name
                    || current.status !== store.status) {
                    setError('선택한 가게 정보가 바뀌었어요. 내 가게에서 확인해 주세요.');
                    return;
                }
            }
            const result = storePreview(source, input);
            if (result.error) setError(result.error);
            else if (result.before === result.after) setError('이미 같은 내용이에요.');
            else setReview({ token: crypto.randomUUID(), preview: result });
        } catch {
            if (request.current === attempt && matches(scope)) setError('최신 정보를 확인하지 못했어요. 다시 시도해 주세요.');
        } finally {
            if (request.current === attempt) {
                request.current = null;
                setChecking(false);
            }
        }
    };
    const transfer = event => {
        if (event.defaultPrevented) return;
        if (event.button !== 0 || event.ctrlKey || event.shiftKey || event.altKey || event.metaKey
            || !prepareStoreTransfer({ ...review, scope, store, input }, useAuthStore.getState())) {
            event.preventDefault();
            setError('이 탭에서 새 요청으로 다시 확인해 주세요.');
            return;
        }
        onNavigate(event);
    };
    const path = store ? '/store/' + store.id + '/edit' : '/store/register';
    return <div className="reserve-messenger-ai-booking sentry-block">
        {review ? <>
            <strong>{review.preview.label}</strong>
            {store && <p>현재 · {review.preview.before}</p>}
            <p>입력할 내용 · {review.preview.after}</p>
            <p>이 탭에서 작성 화면으로 옮겨요. 저장된 초안이 있으면 기존 내용을 유지해요.</p>
            <p>{store ? '수정은 가게 화면에서 저장해야 반영돼요.' : '남은 항목과 등록 조건을 확인한 뒤 직접 등록해 주세요.'}</p>
            {error && <p role="alert">{error}</p>}
            <div className="reserve-messenger-ai-preference-actions">
                <TextLink tone="accent" to={path} state={{ assistantStoreEntry: review.token }} onClick={transfer}>
                    {store ? '확인하고 수정 화면에 입력' : '확인하고 등록 화면에 입력'}
                </TextLink>
                <Button variant="ghost-sm" size="sm" onClick={() => update({})}>다시 작성</Button>
            </div>
        </> : <>
            {fields.length > 1 && <FormSelect aria-label="수정할 항목" value={input.field}
                options={fields.map(field => ({ value: field, label: storeFieldLabels[field] }))}
                onChange={field => update({ field })} />}
            <StoreFields input={input} update={update} error={error} />
            <div className="reserve-messenger-ai-preference-actions">
                <Button size="sm" loading={checking} onClick={preview}>미리보기</Button>
                <TextLink to={path} onClick={onNavigate}>{!store ? '가게 등록하기' : task.kind === 'hours' ? '영업 시간·휴무 수정' : '가게 수정'}</TextLink>
            </div>
        </>}
    </div>;
}
StoreDraft.propTypes = { scope: PropTypes.object.isRequired, store: PropTypes.object, onNavigate: PropTypes.func.isRequired };

function OwnedStoreTask({ scope, onNavigate }) {
    const [selected, setSelected] = useState();
    const { memberId, revision, task } = scope;
    const stores = useQuery({
        queryKey: [...storeKeys.my(), 'assistant-store', memberId, revision, task.expiresAt],
        retry: false, gcTime: 0, staleTime: 0,
        queryFn: ({ signal }) => assistantOwnedStores(scope, signal),
    });
    if (stores.isError) return <DataState compact state="error" title="내 가게를 확인하지 못했어요." error={stores.error}
        onRetry={stores.refetch} retrying={stores.isFetching} />;
    if (stores.isPending) return <AssistantReservationSkeleton label="가게 정보 확인 중" compact />;
    if (!stores.data.length) return <TextLink to="/store/register" onClick={onNavigate}>사업자 가게 등록하기</TextLink>;
    const store = selected === undefined && stores.data.length === 1 ? stores.data[0] : stores.data.find(row => row.id === selected);
    return <div className="reserve-messenger-ai-booking sentry-block">
        {stores.data.length > 1 || !store ? <FormSelect aria-label="관리할 가게" placeholder="가게를 선택해 주세요"
            value={store?.id} onChange={setSelected} options={stores.data.map(row => ({ value: row.id, label: row.label }))} />
            : <strong>{store.label}</strong>}
        {store && <>
            {storeLines(store, task.kind).map(line => <p key={line}>{line}</p>)}
            <StoreDraft key={store.publicId} store={store} scope={scope} onNavigate={onNavigate} />
        </>}
        <TextLink to="/my-stores" onClick={onNavigate}>내 가게</TextLink>
    </div>;
}
OwnedStoreTask.propTypes = { scope: PropTypes.object.isRequired, onNavigate: PropTypes.func.isRequired };

export default function AssistantStoreTask({ kind, memberId, revision, task, onNavigate }) {
    const scope = { task, memberId, revision };
    const ready = useAuthStore(state => matches(scope, state));
    if (!ready || task.kind !== kind) return null;
    if (kind === 'closure') return <div className="reserve-messenger-ai-booking sentry-block">
        <AssistantBusinessTask {...scope} kind={kind} onNavigate={onNavigate} />
        <p>영업을 종료하면 공개 목록에서 가게가 사라져요. 예약·결제·환불·리뷰 기록은 비공개로 보관해요.</p>
        <p>내 가게에서 대상과 처리 내역을 다시 확인한 뒤 직접 결정해 주세요.</p>
    </div>;
    if (kind === 'register') return <StoreDraft scope={scope} onNavigate={onNavigate} />;
    if (kind === 'stores' || kind === 'hours') return <OwnedStoreTask scope={scope} onNavigate={onNavigate} />;
    return null;
}
AssistantStoreTask.propTypes = {
    kind: PropTypes.oneOf(['register', 'stores', 'hours', 'closure']).isRequired,
    memberId: PropTypes.oneOfType([PropTypes.string, PropTypes.number]).isRequired,
    revision: PropTypes.number.isRequired, task: PropTypes.object.isRequired, onNavigate: PropTypes.func.isRequired,
};
