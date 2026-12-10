import { normalizeStorePublicId } from './storePublicAddress';
import { MAX_RESERVATION_GUESTS } from './validation';

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

export function readAiBookingDraft(value, now = Date.now()) {
    const publicId = normalizeStorePublicId(value?.storePublicId);
    if (!publicId || !Number.isSafeInteger(value.expiresAt) || value.expiresAt <= now
        || typeof value.date !== 'string' || typeof value.time !== 'string'
        || !/^\d{4}-\d{2}-\d{2}$/.test(value.date) || !TIME.test(value.time)
        || !Number.isInteger(value.guests) || value.guests < 1 || value.guests > MAX_RESERVATION_GUESTS) return null;
    const date = new Date(value.date + 'T00:00:00Z');
    const slot = Date.parse(value.date + 'T' + value.time + ':00+09:00');
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value.date || !(slot > now)) return null;
    return { storePublicId: publicId, date: value.date, time: value.time, guests: value.guests, expiresAt: value.expiresAt };
}

export function readAiReservationAction(value, now = Date.now()) {
    if (!['UPDATE', 'CANCEL'].includes(value?.kind) || !Number.isSafeInteger(value.expiresAt) || value.expiresAt <= now) return null;
    const keyword = typeof value.keyword === 'string' ? value.keyword.trim().slice(0, 80) : undefined;
    const time = value.kind === 'UPDATE' && typeof value.time === 'string' && TIME.test(value.time) ? value.time : undefined;
    const guests = value.kind === 'UPDATE' && Number.isInteger(value.guests) && value.guests >= 1 && value.guests <= MAX_RESERVATION_GUESTS
        ? value.guests : undefined;
    return { kind: value.kind, keyword, time, guests, expiresAt: value.expiresAt };
}

const RESERVATION_CONFIRMATIONS = {
    CREATE: /^(?:예약(?:을)?\s*)?신청\s*(?:해\s*(?:줘(?:요)?|주세요)|부탁(?:해요|드려요))$/,
    UPDATE: /^(?:예약(?:을)?\s*)?변경\s*(?:해\s*(?:줘(?:요)?|주세요)|부탁(?:해요|드려요))$/,
    CANCEL: /^(?:예약(?:을)?\s*)?취소\s*(?:해\s*(?:줘(?:요)?|주세요)|부탁(?:해요|드려요))$/,
};

export function readAiReservationReply(question, kind) {
    const text = question.trim().replace(/[.!]+$/, '').trim();
    if (/^(?:아니(?:요)?|괜찮아요|그만할게요|하지\s*마(?:세요)?)$/.test(text)) return 'decline';
    if (/^(?:네|예|응|좋아요|(?:그대로\s*)?진행\s*해\s*(?:줘(?:요)?|주세요))$/.test(text)
        || RESERVATION_CONFIRMATIONS[kind]?.test(text.replace(/^(?:네|예|응)[,\s]+/, ''))) return 'confirm';
    return null;
}
