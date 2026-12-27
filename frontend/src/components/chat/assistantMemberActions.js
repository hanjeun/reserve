import { currentTask } from '../../utils/assistantTasks';
import { normalizeStorePublicId } from '../../utils/storePublicAddress';
import feedService from '../../services/feedService';
import reservationService from '../../services/reservationService';
import searchService from '../../services/searchService';
import waitingService from '../../services/waitingService';
import useAuthStore from '../../store/useAuthStore';

const id = value => Number.isSafeInteger(value) && value > 0;

export function memberSessionCurrent({ memberId, revision }, auth = useAuthStore.getState()) {
    return id(memberId) && auth.user?.id === memberId && auth.user.role === 'ADMIN'
        && auth.user.termsAgreed !== false && auth.sessionRevision === revision
        && auth.isLoggedIn && !auth.authRestoring && !auth.isLoggingOut;
}

export function memberTaskCurrent(scope, auth) {
    const { task, kind, storePublicId } = scope;
    return currentTask(task) && kind === task.kind && storePublicId === task.storePublicId && memberSessionCurrent(scope, auth);
}

export function eligibleMemberRow({ kind, memberId, task }, item) {
    if (kind === 'cancelWaiting') {
        const row = item?.entry;
        return id(row?.id) && id(row.storeId) && id(row.entryNumber) && id(row.partySize)
            && Boolean(row.businessDate && item.storeName) && ['WAITING', 'CALLED'].includes(row.status);
    }
    if (!id(item?.id) || item.memberId !== memberId || item.personalInfoHidden || !id(item.storeId)
        || !item.storeName || !item.reservationDate || !item.reservationTime || !id(item.guestCount)) return false;
    if (kind === 'history') return ['COMPLETED', 'REJECTED', 'CANCELLED', 'NO_SHOW'].includes(item.status)
        || item.status === 'UNCONFIRMED' && item.personalUseEnded === true;
    if (kind === 'review') {
        if (item.status !== 'COMPLETED' || !normalizeStorePublicId(item.storePublicId)) return false;
        if (id(item.reviewId)) return !task?.operation || ['edit', 'delete'].includes(task.operation);
        return (!task?.operation || task.operation === 'create') && item.reviewId == null && !item.reviewWritten;
    }
    return kind === 'payment' && (item.depositPaid === true || id(item.depositAmount));
}

export function ownProfile(profile, memberId) {
    return profile?.mine === true && (profile.memberId == null || profile.memberId === memberId)
        && typeof profile.publicId === 'string' && Boolean(profile.publicId.trim()) && typeof profile.nickname === 'string';
}

export async function readMemberProfile(scope, signal) {
    if (signal.aborted || !memberTaskCurrent(scope)) throw new DOMException('조회가 끝났어요.', 'AbortError');
    const profile = await feedService.myProfile(signal);
    if (signal.aborted || !memberTaskCurrent(scope)) throw new DOMException('조회가 끝났어요.', 'AbortError');
    if (profile !== null && !ownProfile(profile, scope.memberId)) throw new Error('내 프로필을 확인할 수 없어요.');
    return profile;
}

// 확인 뒤 바뀐 시각·인원·상태를 이전 선택으로 처리하지 않아요.
export async function changeMemberRow(scope, item, signal, current) {
    const waiting = scope.kind === 'cancelWaiting';
    if (!current() || !['history', 'cancelWaiting'].includes(scope.kind) || !eligibleMemberRow(scope, item)) return 'changed';
    const previous = waiting ? item.entry : item;
    const latest = await (waiting ? searchService.waiting : searchService.reservation)(previous.id, signal);
    const row = waiting ? latest?.entry : latest;
    const details = waiting ? ['businessDate', 'entryNumber', 'partySize'] : ['reservationDate', 'reservationTime', 'guestCount'];
    if (!current() || !eligibleMemberRow(scope, latest) || latest.storeName !== item.storeName
        || ['id', 'storeId', 'status', ...details].some(field => row[field] !== previous[field])) return 'changed';
    if (waiting) {
        const saved = await waitingService.cancel(row.id, signal);
        return saved?.id === row.id && saved.storeId === row.storeId && saved.status === 'CANCELLED' ? 'done' : 'unknown';
    }
    // 삭제는 ApiResponse<Void>의 성공 응답만 인정해요.
    const result = await reservationService.removeReservation(row.id);
    return result == null ? 'done' : 'unknown';
}
