import dayjs from 'dayjs';
import { currentSession, isCurrentSession } from '../api/sessionScope';
import { BOOKING_DEADLINE_OPTIONS, RESERVATION_SLOT_OPTIONS, SERVICE_DOMAIN_OPTIONS } from '../constants/categories';
import { currentTask } from './assistantTasks';
import { normalizeStorePublicId } from './storePublicAddress';

export const storeFieldLabels = {
    registration: '가게 등록', name: '가게 이름', description: '가게 소개',
    times: '영업 시간', breakTimes: '브레이크 타임', closedDays: '정기 휴무', closedDates: '임시 휴무일',
    maxCapacityPerSlot: '최대 예약 인원', reservationSlotMinutes: '시간 선택 간격', bookingDeadlineHours: '예약 마감',
};
const policyFields = ['maxCapacityPerSlot', 'reservationSlotMinutes', 'bookingDeadlineHours'];
export const weekdayNames = ['월', '화', '수', '목', '금', '토', '일'];
const validClock = value => typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
const validRange = value => Array.isArray(value) && value.length === 2 && value.every(validClock) && value[0] < value[1];
const validDay = value => Number.isInteger(value) && value >= 1 && value <= 7;
const validDate = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && dayjs(value).isValid() && dayjs(value).format('YYYY-MM-DD') === value;
const dates = values => values.length ? values.join(', ') : '없음';
const weekdays = values => dates(values.map(value => weekdayNames[value - 1] + '요일'));
const range = pair => pair ? pair.join('–') : '없음';
const change = (field, before, after, values) => ({
    label: storeFieldLabels[field], before, after, values,
    step: ['name', 'description'].includes(field) ? 'identity' : 'operation',
});
const clockPair = (from, to) => {
    if (!from && !to) return null;
    const pair = [from, to].map(item => typeof item === 'string' && /^\d{2}:\d{2}(?::00)?$/.test(item) ? item.slice(0, 5) : '');
    return validRange(pair) ? pair : false;
};

export function storePreview(source, input) {
    const { field, value, remove } = input;
    if (field === 'registration') {
        const name = value?.trim();
        const category = input.category?.trim();
        if (!name || name.length < 2 || name.length > 50) return { error: '가게 이름은 2~50자로 입력해 주세요.' };
        if (category?.length > 30) return { error: '업종은 30자까지 입력할 수 있어요.' };
        const domain = SERVICE_DOMAIN_OPTIONS.find(option => option.value === input.serviceDomain);
        return { label: '새 가게', after: [name, domain?.label, category].filter(Boolean).join(' · '),
            values: { name, ...(category && { category }), ...(domain && { serviceDomain: domain.value }) } };
    }
    if (!source) return { error: '가게 정보를 다시 확인해 주세요.' };
    if (policyFields.includes(field)) {
        if (source.status !== 'ACTIVE' || source.reservationEnabled !== true || source.personalRegistration !== false
            || !['SLOT', 'SESSION', 'DAY'].includes(source.bookingType)) return { error: '가게의 예약 설정을 확인해 주세요.' };
        const interval = field === 'reservationSlotMinutes';
        if (interval && source.bookingType !== 'SLOT') return { error: '시간 단위 예약만 간격을 바꿀 수 있어요.' };
        const options = interval ? RESERVATION_SLOT_OPTIONS : BOOKING_DEADLINE_OPTIONS;
        const capacity = field === 'maxCapacityPerSlot';
        const label = item => capacity ? (Number.isInteger(item) && item >= 1 && item <= 999 ? item + '명' : null)
            : options.find(option => option.value === item)?.label;
        const before = capacity && source[field] == null ? '제한 없음' : label(source[field] ?? (interval ? 30 : 0));
        const after = label(value);
        if (!before || !after) return { error: capacity ? '정원을 1~999명으로 입력해 주세요.' : '예약 조건을 선택해 주세요.' };
        return { label: storeFieldLabels[field], before, after, values: { [field]: value },
            type: source.bookingType, step: interval ? 'booking' : 'booking-policy' };
    }
    if (field === 'name' || field === 'description') {
        const next = value?.trim();
        if (field === 'name' && (!next || next.length < 2 || next.length > 50)) return { error: '가게 이름은 2~50자로 입력해 주세요.' };
        if (field === 'description' && (!next || next.length > 500)) return { error: '가게 소개는 1~500자로 입력해 주세요.' };
        return change(field, source[field] || '없음', next, { [field]: next });
    }
    if (field === 'closedDays' || field === 'closedDates') {
        const weekly = field === 'closedDays';
        const valid = weekly ? validDay : validDate;
        const list = source[field];
        if (!Array.isArray(list) || !list.every(valid)) return { error: '기존 휴무일을 확인하지 못했어요. 가게 수정 화면에서 확인해 주세요.' };
        const selected = weekly ? value : [value];
        if (!Array.isArray(selected) || !selected.length || !selected.every(valid)) return { error: '휴무일을 선택해 주세요.' };
        if (!weekly && dayjs(value).isBefore(dayjs().startOf('day'))) return { error: '오늘 이후 날짜를 선택해 주세요.' };
        const before = [...new Set(list)].sort();
        const next = remove ? before.filter(day => !selected.includes(day)) : [...new Set([...before, ...selected])].sort();
        const format = weekly ? weekdays : dates;
        return change(field, format(before), format(next), { [field]: weekly ? next : next.map(date => dayjs(date)) });
    }
    if (field !== 'times' && field !== 'breakTimes') return { error: '수정할 항목을 선택해 주세요.' };
    const slot = source.reservationEnabled === true && source.bookingType === 'SLOT';
    if (field === 'breakTimes' && !slot) return { error: '브레이크 타임은 시간 단위 예약을 받을 때만 설정할 수 있어요.' };
    const hours = clockPair(source.openTime, source.closeTime);
    const pause = slot ? clockPair(source.breakStartTime, source.breakEndTime) : null;
    if (!hours || pause === false) return { error: '기존 영업 시간을 가게 수정 화면에서 확인해 주세요.' };
    const next = field === 'breakTimes' && remove ? null : value;
    if (!(field === 'breakTimes' && remove) && !validRange(next)) return { error: '시작과 종료 시간을 순서대로 선택해 주세요.' };
    const [open, close] = field === 'times' ? next : hours;
    const rest = field === 'times' ? pause : next;
    if (rest && (rest[0] < open || rest[1] > close)) return { error: '브레이크 타임이 영업 시간 안에 있어야 해요.' };
    return change(field, range(field === 'times' ? hours : pause), range(next), {
        [field]: next?.map(time => dayjs('2000-01-01T' + time + ':00')) ?? null,
    });
}

const authorized = (scope, auth) => currentTask(scope.task) && auth.isLoggedIn && !auth.authRestoring && !auth.isLoggingOut
    && auth.user?.id === scope.memberId && auth.user.role === 'ADMIN' && auth.sessionRevision === scope.revision
    && isCurrentSession(scope.revision);
const supported = {
    register: ['registration'], stores: ['name', 'description'], hours: ['times', 'breakTimes', 'closedDays', 'closedDates'],
    policy: policyFields,
};

// 기록에는 일회용 식별자만 두고 확인한 값은 이 탭에서만 전달해요.
let pending;
function clear() {
    if (!pending) return;
    window.clearTimeout(pending.timer);
    pending.signal.removeEventListener('abort', clear);
    pending = undefined;
}

export function prepareStoreTransfer({ token, scope, input, store, preview }, auth) {
    if (!token || !authorized(scope, auth) || !supported[scope.task.kind]?.includes(input.field)
        || scope.task.kind === 'policy' && (scope.task.approvalEnabled != null || scope.task.policyField && scope.task.policyField !== input.field)
        || !preview?.values || preview.before === preview.after) return false;
    const create = scope.task.kind === 'register';
    if (create !== !store || store && (!Number.isSafeInteger(store.id) || store.id < 1 || !normalizeStorePublicId(store.publicId))) return false;
    clear();
    const { signal } = currentSession();
    const timer = window.setTimeout(clear, Math.min(60_000, Math.max(0, scope.task.expiresAt - Date.now())));
    pending = { token, scope, input, store, preview, timer, signal };
    signal.addEventListener('abort', clear, { once: true });
    return true;
}

export function takeStoreTransfer(token, auth, mode, store) {
    if (!token || pending?.token !== token) return undefined;
    const { scope, input, store: target, preview } = pending;
    clear();
    if (!authorized(scope, auth) || mode !== (target ? 'edit' : 'create')) return null;
    if (target && (store?.ownerId !== scope.memberId || store.personalRegistration !== false || store.id !== target.id
        || store.publicId !== target.publicId || store.name !== target.name || store.status !== target.status)) return null;
    const latest = storePreview(store, input);
    if (latest.error || latest.before !== preview.before || latest.after !== preview.after || latest.type !== preview.type) return null;
    return { ...latest.values, ...(target && { _onboardingStep: latest.step, _onboardingHistory: ['selection'] }) };
}
