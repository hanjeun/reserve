import { normalizeStorePublicId } from './storePublicAddress';
import { MAX_RESERVATION_GUESTS } from './validation';

type BookingDraft = {
    storePublicId: string; expiresAt: number; date: string; time: string; guests: number; zeroDepositOnly?: boolean;
};
type ReservationAction = {
    kind: 'UPDATE' | 'CANCEL'; expiresAt: number; keyword?: string; time?: string; guests?: number;
};

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

export function readAiBookingDraft(value: BookingDraft, now = Date.now()) {
    const publicId = normalizeStorePublicId(value?.storePublicId);
    if (!publicId || !Number.isSafeInteger(value.expiresAt) || value.expiresAt <= now
        || typeof value.date !== 'string' || typeof value.time !== 'string'
        || !/^\d{4}-\d{2}-\d{2}$/.test(value.date) || !TIME.test(value.time)
        || !Number.isInteger(value.guests) || value.guests < 1 || value.guests > MAX_RESERVATION_GUESTS) return null;
    const date = new Date(value.date + 'T00:00:00Z');
    const slot = Date.parse(value.date + 'T' + value.time + ':00+09:00');
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value.date || !(slot > now)) return null;
    return { storePublicId: publicId, date: value.date, time: value.time, guests: value.guests, expiresAt: Math.min(slot, value.expiresAt),
        ...(value.zeroDepositOnly === true && { zeroDepositOnly: true }) };
}

export function readAiReservationAction(value: ReservationAction, now = Date.now()) {
    if (!['UPDATE', 'CANCEL'].includes(value?.kind) || !Number.isSafeInteger(value.expiresAt) || value.expiresAt <= now) return null;
    const keyword = typeof value.keyword === 'string' ? value.keyword.trim().slice(0, 80) : undefined;
    const time = value.kind === 'UPDATE' && typeof value.time === 'string' && TIME.test(value.time) ? value.time : undefined;
    const guests = value.kind === 'UPDATE' && Number.isInteger(value.guests) && value.guests! >= 1 && value.guests! <= MAX_RESERVATION_GUESTS
        ? value.guests : undefined;
    if (value.kind === 'UPDATE' && ((value.time != null && !time) || (value.guests != null && !guests))) return null;
    return { kind: value.kind, keyword, time, guests, expiresAt: value.expiresAt };
}

const ORDINALS = ['첫', '두', '세', '네', '다섯', '여섯', '일곱', '여덟', '아홉', '열'];
const ORDINAL_NAMES = ['첫째', '둘째', '셋째', '넷째', '다섯째', '여섯째', '일곱째', '여덟째', '아홉째', '열째'];

export function readAiReservationOrdinal(question: unknown) {
    if (typeof question !== 'string') return null;
    const text = question.trim().replace(/[.!]+$/, '').trim().replace(/\s*예약$/, '');
    const number = /^(\d{1,2})\s*번(?:째)?$/.exec(text);
    if (number) return Number(number[1]);
    const ordinal = /^([가-힣]+)\s*번째$/.exec(text);
    const index = ordinal ? ORDINALS.indexOf(ordinal[1]) : ORDINAL_NAMES.indexOf(text);
    return index < 0 ? null : index + 1;
}

const RESERVATION_CONFIRMATIONS = {
    CREATE: /^(?:예약(?:을)?\s*)?신청\s*(?:해\s*(?:줘(?:요)?|주세요)|부탁(?:해요|드려요))$/,
    UPDATE: /^(?:예약(?:을)?\s*)?변경\s*(?:해\s*(?:줘(?:요)?|주세요)|부탁(?:해요|드려요))$/,
    CANCEL: /^(?:예약(?:을)?\s*)?취소\s*(?:해\s*(?:줘(?:요)?|주세요)|부탁(?:해요|드려요))$/,
};

export function readAiReservationReply(question: unknown, kind: string) {
    if (typeof question !== 'string' || !Object.hasOwn(RESERVATION_CONFIRMATIONS, kind)) return null;
    const text = question.trim().replace(/[.!]+$/, '').trim();
    if (kind !== 'CREATE' && (readAiReservationOrdinal(text) !== null
        || /^(?:(?:다음|이전)\s*페이지|다른\s*예약(?:\s*선택)?)$/.test(text))) return 'select';
    if (/^(?:아니(?:요)?|괜찮아요|그만(?:할게요)?|중단해\s*(?:줘|주세요))$/.test(text)
        || /^(?:(?:이\s*)?예약(?:을)?\s*)?(?:(?:신청|변경|취소|진행)\s*)?(?:하지\s*(?:마(?:요|세요)?|말아\s*(?:줘|주세요))|안\s*(?:할게요|해요|해도\s*돼요))$/.test(text)) return 'decline';
    // 선택·동의·실행은 별도 단계예요. 짧은 긍정이나 질문은 실행 권한을 부여하지 않아요.
    const command = text.replace(/^(?:네|예|응)[,\s]+/, '');
    if (RESERVATION_CONFIRMATIONS[kind as keyof typeof RESERVATION_CONFIRMATIONS].test(command)) return 'confirm';
    if (/^(?:네|예|응|좋아요|(?:그대로\s*)?진행\s*해\s*(?:줘(?:요)?|주세요))[?？]*$/.test(text)
        || /(?:신청|변경|취소)\s*(?:해\s*(?:줘(?:요)?|주세요)|부탁(?:해요|드려요))[?？]*$/.test(text)) return 'clarify';
    return null;
}
