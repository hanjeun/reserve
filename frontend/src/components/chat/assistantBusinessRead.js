import storeService from '../../services/storeService';
import { isCurrentSession } from '../../api/sessionScope';
import useAuthStore from '../../store/useAuthStore';
import { currentTask } from '../../utils/assistantTasks';
import { canCloseStore } from '../../utils/lifecycleReadiness';
import { normalizeStorePublicId } from '../../utils/storePublicAddress';

const count = value => Number.isSafeInteger(value) && value >= 0;
const clock = value => /^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(value) ? value.slice(0, 5) : null;
const closureChecks = [
    ['unresolvedReservations', '미처리 예약'], ['activeAdvertisements', '진행 중인 광고'],
    ['unresolvedRefunds', '미처리 환불'], ['openPaymentIssues', '결제 대사'], ['unfinishedWebhooks', '결제 알림 처리'],
];
const intake = { OFF: '고객 접수 꺼짐', ONSITE: '현장 접수', REMOTE: '원격 접수', BOTH: '현장·원격 접수' };

export const approvalLabel = enabled => enabled ? '자동 승인' : '직접 승인';
export const matchesBusinessSession = (auth, memberId, revision) => auth.isLoggedIn && !auth.isLoggingOut && !auth.authRestoring
    && auth.user?.id === memberId && ['BUSINESS', 'ADMIN'].includes(auth.user.role)
    && auth.sessionRevision === revision && isCurrentSession(revision);
export const validBusinessTask = ({ memberId, revision, task }) => currentTask(task)
    && matchesBusinessSession(useAuthStore.getState(), memberId, revision);
export const canChangeApproval = store => store.status === 'ACTIVE' && store.reservationEnabled === true
    && store.personalRegistration === false && typeof store.autoApprovalEnabled === 'boolean';

// 응답에서 운영 작업에 필요한 필드만 남겨요. 연락처, 제재 사유와 고객 정보는 보관하지 않아요.
export function businessStore(row, memberId) {
    if (!Number.isSafeInteger(row?.id) || row.id < 1 || row.ownerId !== memberId || row.personalRegistration !== false
        || !normalizeStorePublicId(row.publicId) || typeof row.name !== 'string' || !row.name.trim()) return null;
    const { id, publicId, name, status, personalRegistration, reservationEnabled, autoApprovalEnabled,
        waitingIntakeMode, waitingPaused, maxCapacityPerSlot, reservationSlotMinutes, bookingType, bookingDeadlineHours } = row;
    const days = Array.isArray(row.closedDays) ? row.closedDays.map(day => ' 월화수목금토일'[day]).filter(Boolean) : [];
    return { id, publicId, name, status, personalRegistration, reservationEnabled, autoApprovalEnabled,
        waitingIntakeMode, waitingPaused, maxCapacityPerSlot, reservationSlotMinutes, bookingType, bookingDeadlineHours,
        open: clock(row.openTime), close: clock(row.closeTime), start: clock(row.breakStartTime), end: clock(row.breakEndTime), days };
}

export function storeLines(store, kind) {
    if (kind === 'hours') return [
        store.open && store.close ? '영업 시간 · ' + store.open + '–' + store.close : '영업 시간은 가게 수정 화면에서 확인해 주세요.',
        store.start && store.end && '휴게 시간 · ' + store.start + '–' + store.end,
        store.days.length > 0 && '정기 휴무 · 매주 ' + store.days.join('·'),
    ].filter(Boolean);
    if (kind === 'businessWaiting') return [
        Object.hasOwn(intake, store.waitingIntakeMode) ? intake[store.waitingIntakeMode] : '접수 방식 확인 필요',
        store.waitingPaused === true && '지금은 접수를 잠시 멈췄어요.',
    ].filter(Boolean);
    if (kind === 'customers') return ['고객 이름은 일부만 보여요. 예약 제한과 상세 사유는 사업자 화면에서 확인해 주세요.'];
    if (kind !== 'policy' && kind !== 'stores') return [];
    if (store.reservationEnabled !== true) return ['예약 접수 설정을 가게 수정 화면에서 확인해 주세요.'];
    return [
        typeof store.autoApprovalEnabled === 'boolean' && '예약 · ' + approvalLabel(store.autoApprovalEnabled),
        store.maxCapacityPerSlot > 0 && '정원 · ' + store.maxCapacityPerSlot + '명',
        store.bookingType === 'SLOT' && store.reservationSlotMinutes > 0 && '예약 간격 · ' + store.reservationSlotMinutes + '분',
        kind === 'policy' && count(store.bookingDeadlineHours) && '예약 마감 · '
            + (store.bookingDeadlineHours ? '방문 ' + store.bookingDeadlineHours + '시간 전' : '제한 없음'),
    ].filter(Boolean);
}

function statisticsLines(data, range) {
    const counts = data?.statusBreakdown;
    if (!counts || typeof counts !== 'object' || Array.isArray(counts) || !Object.values(counts).every(count)) {
        throw new Error('Invalid reservation counts');
    }
    const total = Object.values(counts).reduce((sum, n) => sum + n, 0);
    const lines = ['최근 ' + range.slice(0, -1) + '일 · 예약 ' + total + '건 · 방문 완료 ' + (counts.COMPLETED ?? 0) + '건'];
    if (counts.CONFIRMED || counts.NO_SHOW || counts.CANCELLED) {
        lines.push('확정 ' + (counts.CONFIRMED ?? 0) + '건 · 취소 ' + (counts.CANCELLED ?? 0) + '건 · 노쇼 ' + (counts.NO_SHOW ?? 0) + '건');
    }
    if (Number.isSafeInteger(data.totalDepositRevenue)) {
        lines.push('환불 차감 후 예약금 · ' + data.totalDepositRevenue.toLocaleString('ko-KR') + '원');
    }
    const trend = data.reservationTrend;
    if (Array.isArray(trend) && trend.length && trend.every(row => count(row?.value) && /^\d{4}-\d{2}-\d{2}$/.test(row.date))) {
        const peak = trend.reduce((best, day) => best.value >= day.value ? best : day);
        if (peak.value > 0) lines.push('예약이 가장 많았던 날 · ' + peak.date + ' · ' + peak.value + '건');
    }
    if (counts.PENDING) lines.push('승인 대기 ' + counts.PENDING + '건의 방문일을 먼저 확인해 보세요.');
    else if (counts.NO_SHOW) lines.push('노쇼 ' + counts.NO_SHOW + '건이 있어요. 방문 전 안내를 점검해 보세요.');
    else if (!total) lines.push('공개된 예약 시간과 정원을 확인해 보세요.');
    return lines;
}

export const businessReads = {
    async businessBooking(id) {
        const active = await storeService.getActiveReservationsCount(id);
        if (!count(active)) throw new Error('Invalid active reservation count');
        return ['승인 대기·예약 확정 · 총 ' + active + '건'];
    },
    async analytics(id, range = '30d') {
        return statisticsLines(await storeService.getStatistics(id, range), range);
    },
    async closure(id) {
        const result = await storeService.getClosureReadiness(id);
        if (typeof result?.canClose !== 'boolean' || !closureChecks.every(([field]) => count(result[field]))) {
            throw new Error('Invalid store readiness');
        }
        const pending = closureChecks.filter(([field]) => result[field] > 0);
        if (pending.length && canCloseStore(result)) throw new Error('Inconsistent store readiness');
        return [canCloseStore(result) ? '현재 영업 종료를 막는 내역이 없어요. 내 가게에서 다시 확인해 주세요.'
            : '영업 종료 전에 처리할 항목이 있어요.', ...pending.map(([field, label]) => label + ' · ' + result[field] + '건')];
    },
};

export async function compareOwnedStores(stores, signal, range = '30d') {
    const rows = await storeService.getMyStoreComparison(range, signal);
    const owned = new Map(stores.map(store => [store.publicId, store.label]));
    if (!Array.isArray(rows) || !rows.every(row => owned.has(row?.storePublicId) && count(row.reservations)
        && count(row.completed) && row.completed <= row.reservations)) throw new Error('Invalid store comparison');
    return rows.map(row => ({ publicId: row.storePublicId, name: owned.get(row.storePublicId),
        reservations: row.reservations, completed: row.completed }));
}
