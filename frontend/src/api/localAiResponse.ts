type AiRecord = Record<string, unknown>;

export type AiReservationSummary = {
    storeName: string;
    date: string;
    time: string;
    status: string;
};

export function isAiRecord(value: unknown): value is AiRecord {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

const text = (value: unknown) => typeof value === 'string' ? value : undefined;
const flag = (value: unknown) => typeof value === 'boolean' ? value : undefined;
const count = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) ? value : undefined;

function readAvailability(value: unknown) {
    if (!isAiRecord(value)) return undefined;
    return {
        date: text(value.date),
        guests: count(value.guests),
        fromTime: text(value.fromTime),
        untilTime: text(value.untilTime),
        dayBooking: flag(value.dayBooking),
        available: flag(value.available),
        times: Array.isArray(value.times) ? value.times.filter((time): time is string => typeof time === 'string') : undefined,
        totalTimes: count(value.totalTimes),
        notice: text(value.notice),
    };
}

function readStore(value: unknown) {
    if (!isAiRecord(value) || typeof value.name !== 'string') return undefined;
    return {
        publicId: text(value.publicId),
        name: value.name,
        address: text(value.address),
        mainImageUrl: text(value.mainImageUrl),
        availability: readAvailability(value.availability),
        verifiedBusiness: flag(value.verifiedBusiness),
    };
}

function readPost(value: unknown) {
    if (!isAiRecord(value) || (value.type !== 'BENEFIT' && value.type !== 'FEED')
        || typeof value.publicId !== 'string' || typeof value.title !== 'string') return undefined;
    return { type: value.type, publicId: value.publicId, title: value.title, description: text(value.description) };
}

function readReservation(value: unknown): AiReservationSummary | undefined {
    if (!isAiRecord(value) || typeof value.date !== 'string' || typeof value.time !== 'string') return undefined;
    return { storeName: text(value.storeName) ?? '', date: value.date, time: value.time, status: text(value.status) ?? '' };
}

function readSource(value: unknown) {
    if (!isAiRecord(value) || typeof value.title !== 'string' || typeof value.path !== 'string') return undefined;
    return { title: value.title, path: value.path };
}

function readRows<T>(rows: unknown[], read: (value: unknown) => T | undefined): T[] {
    return rows.map(read).filter((row): row is T => row !== undefined);
}

export function readAiCollections(value: AiRecord) {
    // 응답 전체를 버리지 않고 잘못된 행만 제외한다.
    return {
        ...(Array.isArray(value.stores) && { stores: readRows(value.stores, readStore) }),
        ...(Array.isArray(value.posts) && { posts: readRows(value.posts, readPost) }),
        ...(Array.isArray(value.reservations) && { reservations: readRows(value.reservations, readReservation) }),
        ...(Array.isArray(value.sources) && { sources: readRows(value.sources, readSource) }),
    };
}

const choices: Record<string, readonly string[]> = {
    theme: ['dark', 'light', 'system'], surface: ['standard', 'glass'],
    season: ['on', 'off'], bubble: ['blue', 'violet', 'teal', 'rose', 'neutral'],
    background: ['default', 'sky', 'mint', 'lavender', 'gray'],
    font: ['default', 'large', 'largest'], preview: ['on', 'off'],
};

function readControls(input: unknown) {
    if (!isAiRecord(input)) return undefined;
    const { kind, setting, value, expiresAt } = input;
    if (kind === 'unread' || kind === 'reply') return { kind } as const;
    if (typeof setting !== 'string') return undefined;
    const group = setting === 'all' || setting === 'chat';
    if (!group && !Object.hasOwn(choices, setting)) return undefined;
    if (kind === 'read') return { kind, setting } as const;
    if (kind !== 'change' || group || typeof value !== 'string' || !choices[setting]?.includes(value)
        || typeof expiresAt !== 'number' || !Number.isSafeInteger(expiresAt) || expiresAt <= 0
        || expiresAt > Date.now() + 10 * 60_000) return undefined;
    return { kind, setting, value, expiresAt } as const;
}

export function readAiResult(value: unknown) {
    if (!isAiRecord(value) || typeof value.message !== 'string') return undefined;
    if (value.localExplanation === true) {
        if (value.privateData !== true || value.deviceExplanation || value.controls || value.bookingDraft || value.reservationAction
            || value.supportOffer || value.searchContext || [value.reservations, value.stores, value.posts, value.sources]
                .some(list => list != null && (!Array.isArray(list) || list.length))) return undefined;
        return { message: value.message, privateData: true, localExplanation: true };
    }
    if (value.deviceExplanation === true) {
        if (value.privateData !== true || value.controls || value.bookingDraft || value.reservationAction || value.supportOffer) return undefined;
        return { message: value.message, privateData: true, deviceExplanation: true };
    }
    if (value.controls != null) {
        const controls = readControls(value.controls);
        if (!controls || value.privateData !== true || value.bookingDraft || value.reservationAction || value.supportOffer) return undefined;
        return { message: value.message, controls, privateData: true };
    }
    // 개인 예약은 이전 응답에서 표시 값이 누락된 경우에도 대화 문맥이나 기록에 저장하지 않는다.
    const personal = Array.isArray(value.reservations) && value.reservations.length > 0;
    return {
        message: value.message,
        ...readAiCollections(value),
        ...(typeof value.needsCondition === 'boolean' && { needsCondition: value.needsCondition }),
        ...((personal || typeof value.privateData === 'boolean') && { privateData: personal || value.privateData === true }),
        ...(isAiRecord(value.searchContext) && { searchContext: value.searchContext }),
        ...(isAiRecord(value.bookingDraft) && { bookingDraft: value.bookingDraft }),
        ...(isAiRecord(value.reservationAction) && { reservationAction: value.reservationAction }),
        ...(isAiRecord(value.supportOffer) && { supportOffer: value.supportOffer }),
    };
}
