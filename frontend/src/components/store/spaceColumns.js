export const spaceColumns = [
    { dataIndex: 'time', title: '시간', width: 70 },
    { dataIndex: 'reservationCount', title: '예약', width: 64 },
    { dataIndex: 'guestCount', title: '인원', width: 64 },
    { dataIndex: 'remainingCapacity', title: '잔여석', width: 82 },
];

export const spaceSortOptions = [
    { value: 'time', label: '시간순' },
    { value: 'late', label: '늦은 시간순' },
    { value: 'bookings', label: '예약 많은 순' },
    { value: 'guests', label: '인원 많은 순' },
    { value: 'seats', label: '잔여석 많은 순' },
];

export function spaceSort(params) {
    const key = params.get('slotSort');
    return spaceSortOptions.some(option => option.value === key) ? key : 'time';
}

const availableSeats = slot => slot.available ? slot.remainingCapacity ?? Infinity : -1;

export function sortedSpaceSlots(slots, sort) {
    const compare = {
        bookings: (a, b) => b.reservationCount - a.reservationCount,
        guests: (a, b) => b.guestCount - a.guestCount,
        seats: (a, b) => availableSeats(b) - availableSeats(a),
        late: (a, b) => b.time.localeCompare(a.time),
    };
    // 예약 마감·제한 없음과 동률은 시간순으로 고정하고 조회 캐시는 건드리지 않는다.
    return [...slots].sort((a, b) => compare[sort]?.(a, b) || a.time.localeCompare(b.time));
}
