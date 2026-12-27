import reservationService from '../../services/reservationService';
import waitingService from '../../services/waitingService';
import storeService from '../../services/storeService';
import { RESERVATION_STATUS_LABELS } from '../../constants/status';
import { businessStore, validBusinessTask } from './assistantBusinessRead';

const size = 5;
const date = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
const hour = value => typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(value);
const count = value => Number.isSafeInteger(value) && value >= 0;
const positive = value => count(value) && value > 0;
const check = ok => { if (!ok) throw new Error('Invalid business operation'); };
const matches = (a, b, keys) => Boolean(a && b && keys.every(key => a[key] === b[key]));

function pageOf(data, page, select) {
    const meta = data?.page ?? data;
    check(Array.isArray(data?.content) && (meta.number == null || meta.number === page));
    const rows = data.content.map(select);
    check(new Set(rows.map(row => row.id)).size === rows.length);
    return { rows, more: count(meta.totalPages) ? page + 1 < meta.totalPages : data.last === false };
}

function booking(row, store) {
    check(positive(row?.id) && row.storeId === store.id && row.storePublicId === store.publicId
        && row.personalRegistration === false && Object.hasOwn(RESERVATION_STATUS_LABELS, row.status)
        && typeof row.reservationCode === 'string' && /^[A-Za-z0-9-]{1,60}$/.test(row.reservationCode)
        && date(row.reservationDate) && hour(row.reservationTime) && positive(row.guestCount));
    const { id, reservationCode: code, reservationDate: day, reservationTime: time, guestCount: guests, status } = row;
    return { id, code, day, time, guests, status, free: row.depositAmount === 0 && row.depositPaid === false,
        checkedIn: Boolean(row.checkedInAt || row.manualVisitConfirmedAt) };
}

export const decisionStatus = { approve: 'CONFIRMED', reject: 'REJECTED', cancel: 'CANCELLED', complete: 'COMPLETED' };
export const decisionLabel = { approve: '승인', reject: '거절', cancel: '예약 취소', complete: '방문 완료', call: '호출', seat: '입장', create: '현장 접수' };
export function bookingDecisions(item) {
    if (!item.free) return [];
    if (item.status === 'PENDING') return ['approve', 'reject'];
    if (item.status !== 'CONFIRMED' && item.status !== 'UNCONFIRMED') return [];
    const today = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
    return [...(item.day <= today ? ['complete'] : []), ...(item.checkedIn ? [] : ['cancel'])];
}

export async function readBookings(store, page, status, signal) {
    const data = await reservationService.getStoreReservations({
        storeId: store.id, sort: 'recent', page, size, ...(status !== 'ALL' && { status }),
    }, signal);
    return pageOf(data, page, row => {
        check(status === 'ALL' || row?.status === status);
        return booking(row, store);
    });
}

async function currentBooking(store, item, signal) {
    // 개인 예약 상세 API는 예약자 전용이라 가게 소유자 목록에서 정확한 코드를 다시 찾아요.
    const data = await reservationService.getStoreReservations({
        storeId: store.id, sort: 'recent', page: 0, size, search: item.code,
    }, signal);
    const exact = pageOf(data, 0, row => booking(row, store)).rows.filter(row => row.id === item.id && row.code === item.code);
    return exact.length === 1 ? exact[0] : null;
}

function entry(row, store) {
    check(positive(row?.id) && row.storeId === store.id && date(row.businessDate) && positive(row.entryNumber)
        && positive(row.partySize) && row.partySize <= 100 && ['WAITING', 'CALLED', 'SEATED', 'CANCELLED'].includes(row.status));
    const { id, businessDate: day, entryNumber: number, partySize: guests, status } = row;
    return { id, day, number, guests, status };
}

export async function readQueue(store, signal) {
    const board = await waitingService.getBoard(store.id, signal);
    check(board?.storeId === store.id && Array.isArray(board.entries) && date(board.businessDate)
        && typeof board.waitingPaused === 'boolean');
    const entries = board.entries.map(row => entry(row, store)).sort((a, b) => a.day.localeCompare(b.day) || a.number - b.number);
    check(new Set(entries.map(row => row.id)).size === entries.length
        && new Set(entries.map(row => row.day + '/' + row.number)).size === entries.length);
    return { day: board.businessDate, paused: board.waitingPaused, mode: board.waitingIntakeMode, entries };
}

export async function readCustomers(store, page, section, signal) {
    const noShows = section === 'noShow';
    const data = noShows
        ? await reservationService.getNoShowMembers(store.id, { filter: 'all', sort: 'recent', page, size }, signal)
        : await reservationService.getBusinessCustomers({ storeId: store.id, page, size }, signal);
    return pageOf(data, page, row => {
        check(row?.storeId === store.id && positive(row.memberId));
        const initial = typeof row.name === 'string' ? Array.from(row.name.trim())[0] : null;
        const name = initial ? initial + '••' : '고객';
        if (noShows) {
            check(count(row.retainedCount));
            return { id: row.memberId, name, noShows: row.retainedCount,
                latestNoShow: date(row.latestNoShowDate) ? row.latestNoShowDate : null };
        }
        check(count(row.reservations) && count(row.completed) && count(row.noShows));
        return { id: row.memberId, name, reservations: row.reservations, completed: row.completed, noShows: row.noShows,
            latestVisit: date(row.latestVisit) ? row.latestVisit : null };
    });
}

export async function readHistory(store, customer, page, signal) {
    const data = await reservationService.getBusinessCustomerHistory(store.id, customer.id, 'reservations', { page, size }, signal);
    return pageOf(data, page, row => {
        check(positive(row?.id) && date(row.visitDate) && (row.visitTime == null || hour(row.visitTime))
            && Object.hasOwn(RESERVATION_STATUS_LABELS, row.status));
        return { id: row.id, day: row.visitDate, time: row.visitTime?.slice(0, 5), status: row.status };
    });
}

const bookingFields = ['id', 'code', 'day', 'time', 'guests', 'free'];
const entryFields = ['id', 'day', 'number', 'guests'];
const changed = { outcome: 'changed' };
const unknown = { outcome: 'unknown' };

async function decideBooking(store, intent, signal, current) {
    const { item, operation, reason } = intent;
    const before = await currentBooking(store, item, signal);
    if (!current() || !matches(before, item, [...bookingFields, 'checkedIn', 'status'])
            || !bookingDecisions(before).includes(operation)) return changed;
    const actions = {
        approve: () => reservationService.approveReservation(item.id),
        complete: () => reservationService.completeReservation(item.id),
        reject: () => reservationService.rejectReservation(item.id, reason),
        cancel: () => reservationService.storeCancelReservation(item.id, reason),
    };
    if (['reject', 'cancel'].includes(operation) && (!reason?.trim() || reason.length > 200)) return changed;
    try {
        const response = await actions[operation]();
        if (response?.refundRequested === true) return unknown;
    } catch {
        // 응답을 받지 못해도 다시 쓰지 않고 현재 상태만 확인해요.
    }
    if (!current()) return unknown;
    const after = await currentBooking(store, item, signal).catch(() => null);
    return current() && matches(after, item, bookingFields) && after.status === decisionStatus[operation]
        ? { outcome: 'verified', message: item.code + ' · 현재 ' + RESERVATION_STATUS_LABELS[after.status] + ' 상태예요.' } : unknown;
}

async function changeQueue(store, intent, signal, current) {
    const { item, operation, day } = intent;
    const board = await readQueue(store, signal);
    if (!current() || day !== board.day) return changed;
    if (operation === 'create') {
        if (board.paused || !positive(intent.guests) || intent.guests > 100 || !intent.clientRequestId) return changed;
        try {
            const result = entry(await waitingService.create(store.id,
                { partySize: intent.guests, clientRequestId: intent.clientRequestId }, signal), store);
            if (!current() || result.day !== day || result.guests !== intent.guests) return unknown;
            return { outcome: 'verified', message: result.day + ' · ' + result.number + '번 · ' + result.guests + '명 접수 내역을 확인했어요.' };
        } catch {
            return unknown;
        }
    }
    const calling = operation === 'call';
    const selected = calling ? board.entries.find(row => row.status === 'WAITING')
        : board.entries.find(row => row.status === 'CALLED' && row.id === item.id);
    if (!matches(selected, item, [...entryFields, 'status'])) return changed;
    const target = calling ? 'CALLED' : 'SEATED';
    const confirmed = row => current() && matches(row, item, entryFields) && row.status === target;
    const verified = { outcome: 'verified', message: item.day + ' · ' + item.number + '번 · ' + (calling ? '호출됨' : '입장 완료') };
    try {
        const saved = entry(await waitingService.updateStatus(store.id, item.id, target, signal), store);
        if (confirmed(saved)) return verified;
    } catch {
        // 결과가 불확실한 호출은 명단을 다시 확인하고 재호출하지 않아요.
    }
    if (!current()) return unknown;
    const latest = await readQueue(store, signal).catch(() => null);
    return confirmed(latest?.entries.find(row => row.id === item.id)) ? verified : unknown;
}

export async function applyBusinessOperation(scope, store, intent, signal) {
    const { task, memberId } = scope;
    const current = () => !signal.aborted && validBusinessTask(scope);
    const bookingTask = task.kind === 'businessBooking' && Object.hasOwn(decisionStatus, intent.operation);
    const waitingTask = task.kind === 'businessWaiting' && ['create', 'call', 'seat'].includes(intent.operation);
    if (!current() || (!bookingTask && !waitingTask) || (task.operation && task.operation !== intent.operation)) return changed;
    const latest = businessStore(await storeService.getStoreForEdit(store.id), memberId);
    if (!current() || !matches(latest, store, ['id', 'publicId', 'name']) || latest.status !== 'ACTIVE') return changed;
    return bookingTask ? decideBooking(store, intent, signal, current) : changeQueue(store, intent, signal, current);
}
