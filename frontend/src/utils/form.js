/**
 * RESERVE - 폼 유틸리티
 */
import { bookingOpeningFromForm } from './bookingOpening';

/*
 * 첫 오류 필드를 필요한 경우에만 세로로 이동한다. inline: nearest를 유지해 가로 뷰포트 이동을 막는다.
 */
export const SCROLL_TO_FIRST_ERROR = {
    behavior: 'smooth',
    block: 'center',
    inline: 'nearest',
    scrollMode: 'if-needed',
};

// null/undefined/빈 문자열이 아닐 때만 append
const appendOptional = (fd, key, val) => {
    if (val != null && val !== '') fd.append(key, val);
};

// 빈 값(null/undefined/빈 문자열)이면 '' — 서버에서 "제한 없음"으로 읽는다
const optionalString = (val) => ((val != null && val !== '') ? String(val) : '');

const boolString = (val) => (val ? 'true' : 'false');

// multipart 배열: 같은 키를 여러 번 append, 비었으면 빈 문자열 하나
const appendList = (fd, key, list) => {
    if (list.length === 0) fd.append(key, '');
    else list.forEach(v => fd.append(key, v));
};

// 문자열이면 그대로, dayjs 면 format — 둘 다 아니면 undefined
const formatValue = (d, pattern) => (typeof d === 'string' ? d : d?.format?.(pattern));

// 영업 시간 + 브레이크 타임(선택)
const appendHours = (fd, values) => {
    if (values.times) {
        fd.append('openTime',  values.times[0].format('HH:mm'));
        fd.append('closeTime', values.times[1].format('HH:mm'));
    }
    if (Object.hasOwn(values, 'breakTimes')) {
        fd.append('breakStartTime', formatValue(values.breakTimes?.[0], 'HH:mm') || '');
        fd.append('breakEndTime', formatValue(values.breakTimes?.[1], 'HH:mm') || '');
    }
};

/**
 * 가게 등록/수정용 FormData 생성
 * @param {Object} values - 폼 값
 * @returns {FormData}
 */
export const buildStoreFormData = (values) => {
    const fd = new FormData();

    // 필수 필드
    fd.append('name',        values.name);
    fd.append('category',    values.category);
    fd.append('serviceDomain', values.serviceDomain);
    fd.append('address',     values.address);
    fd.append('phone',       values.phone);
    fd.append('description', values.description || '');
    fd.append('noShowDeposit', values.noShowDeposit || 0);

    // 선택적 위치 정보
    appendOptional(fd, 'zipCode',       values.zipCode);
    appendOptional(fd, 'addressDetail', values.addressDetail);
    appendOptional(fd, 'latitude',      values.latitude);
    appendOptional(fd, 'longitude',     values.longitude);

    // 환불 정책 (기본값 포함)
    fd.append('fullRefundDays',    values.fullRefundDays    ?? 3);
    fd.append('partialRefundDays', values.partialRefundDays ?? 1);
    fd.append('partialRefundRate', values.partialRefundRate ?? 50);

    // 예약 슬롯 정책
    if (Object.hasOwn(values, 'maxCapacityPerSlot')) fd.append('maxCapacityPerSlot', optionalString(values.maxCapacityPerSlot));
    fd.append('autoApprovalEnabled',      boolString(values.autoApprovalEnabled));
    if (values.autoCompletionEnabled != null) fd.append('autoCompletionEnabled', boolString(values.autoCompletionEnabled));
    if (values.serviceDurationMinutes != null) fd.append('serviceDurationMinutes', values.serviceDurationMinutes);
    fd.append('allowLatePayment',          boolString(values.allowLatePayment));
    fd.append('allowDuplicateReservation', boolString(values.allowDuplicateReservation));
    fd.append('emailNotificationEnabled',  boolString(values.emailNotificationEnabled));
    appendOptional(fd, 'waitingIntakeMode', values.waitingIntakeMode);
    if (values.reservationEnabled != null) fd.append('reservationEnabled', boolString(values.reservationEnabled));
    if (values.imageAutoplayEnabled != null) {
        fd.append('imageAutoplayEnabled', boolString(values.imageAutoplayEnabled));
    }
    if (values.squareListImage != null) {
        fd.append('squareListImage', boolString(values.squareListImage));
    }

    // 누락 = 유지, 명시적인 0/빈 값 = 제한 없음.
    if (Object.hasOwn(values, 'bookingDeadlineHours')) fd.append('bookingDeadlineHours', optionalString(values.bookingDeadlineHours));
    if (values.bookingOpeningMode && values.reservationEnabled !== false) {
        const opening = bookingOpeningFromForm(values);
        fd.append('bookingOpeningScheduled', boolString(opening != null));
        if (opening) {
            appendOptional(fd, 'bookingOpensAt', opening.opensAt);
            appendOptional(fd, 'bookingOpeningFrom', opening.from);
            appendOptional(fd, 'bookingOpeningTo', opening.to);
        }
    }

    // multipart 배열은 같은 키를 반복해 추가해야 서버의 List로 바인딩된다.

    // 값 누락은 기존 값 유지, 빈 문자열은 명시적 해제를 뜻한다.
    if (Object.hasOwn(values, 'closedDays')) appendList(fd, 'closedDays', (values.closedDays ?? []).map(String));

    const closedDates = (values.closedDates ?? [])
        .map(d => formatValue(d, 'YYYY-MM-DD'))
        .filter(Boolean);
    if (Object.hasOwn(values, 'closedDates')) appendList(fd, 'closedDates', closedDates);

    // 예약 방식이 없을 때 SLOT 기본값으로 정규화한다.

    if (Object.hasOwn(values, 'bookingType')) fd.append('bookingType', values.bookingType || 'SLOT');

    // 회차 목록 — 명시적으로 비운 경우에만 빈 문자열을 보낸다.
    // SESSION 이 아닐 때도 보낸다. 서버가 방식에 따라 버릴지 말지 정한다 —
    //   프론트가 미리 거르면 두 곳이 같은 규칙을 알고 있어야 해서 언젠가 어긋난다.
    const sessionTimes = (values.sessionTimes ?? [])
        .map(t => formatValue(t, 'HH:mm'))
        .filter(Boolean);
    if (Object.hasOwn(values, 'sessionTimes')) appendList(fd, 'sessionTimes', sessionTimes);

    // 운영 기간: 누락은 유지, 입력 필드를 비우면 두 경계를 명시적으로 해제한다.
    const period = values.operatingPeriod ?? [];
    const toIso = (d) => formatValue(d, 'YYYY-MM-DD') || '';
    if (Object.hasOwn(values, 'operatingPeriod')) {
        fd.append('openDate', toIso(period[0]));
        fd.append('closeDate', toIso(period[1]));
    }

    // 빈 값 = 제한 없음
    if (Object.hasOwn(values, 'maxAdvanceBookingDays')) fd.append('maxAdvanceBookingDays', optionalString(values.maxAdvanceBookingDays));

    fd.append('paymentTimeoutMinutes',  values.paymentTimeoutMinutes  ?? 30);
    fd.append('reservationSlotMinutes', values.reservationSlotMinutes ?? 30);
    fd.append('nearbyRadiusKm',         values.nearbyRadiusKm ?? 3);

    // 영업 시간 · 브레이크 타임
    appendHours(fd, values);

    return fd;
};
