import { expect, it } from 'vitest';
import { readAiBookingDraft, readAiReservationAction, readAiReservationOrdinal, readAiReservationReply } from './aiBookingDraft';

it.each([
    ['CREATE', '네, 예약 신청해 주세요.'], ['CREATE', '신청해줘'], ['UPDATE', '예약을 변경해 주세요!'],
    ['UPDATE', '변경 부탁드려요'], ['CANCEL', '취소해줘'], ['CANCEL', '네, 취소해 주세요.'],
])('executes only the named booking action %s for %s', (kind, text) => {
    expect(readAiReservationReply(text, kind)).toBe('confirm');
    for (const other of ['CREATE', 'UPDATE', 'CANCEL'].filter(item => item !== kind)) {
        expect(readAiReservationReply(text, other)).not.toBe('confirm');
    }
});

it.each(['네', '예', '응', '좋아요', '그대로 진행해 줘', '진행해 주세요', '취소해 줘?', '취소해 주세요？',
    '환불된다면 취소해 줘', '아니, 취소해 줘', '예약 변경해 줘?', '신청해 주세요?'])('requires clarification for %s', text => {
    for (const kind of ['CREATE', 'UPDATE', 'CANCEL']) expect(readAiReservationReply(text, kind)).toBe('clarify');
});

it.each(['아니요', '하지마', '예약을 취소하지 마세요', '취소하지 말아줘', '신청 안 할게요', '그만할게요'])('declines %s', text => {
    expect(readAiReservationReply(text, 'CANCEL')).toBe('decline');
});

it('keeps new questions separate from a pending reservation', () => {
    expect(readAiReservationReply('예약 취소하면 얼마가 환불돼요?', 'CANCEL')).toBeNull();
    expect(readAiReservationReply('예약 취소해 줘', 'UNKNOWN')).toBeNull();
    expect(readAiReservationReply(null, 'CREATE')).toBeNull();
});

it('handles whole ordinals locally without treating them as confirmations', () => {
    const labels = ['첫', '두', '세', '네', '다섯', '여섯', '일곱', '여덟', '아홉', '열'];
    const alternate = ['첫째', '둘째', '셋째', '넷째', '다섯째', '여섯째', '일곱째', '여덟째', '아홉째', '열째'];
    labels.forEach((value, index) => {
        for (const label of [value + ' 번째', value + '번째 예약', alternate[index], (index + 1) + '번 예약']) {
            expect(readAiReservationOrdinal(label)).toBe(index + 1);
            expect(readAiReservationReply(label, 'UPDATE')).toBe('select');
            expect(readAiReservationReply(label, 'CANCEL')).toBe('select');
        }
    });
    for (const text of ['두 번째 말고', '첫째가 맞아?', '2명', '두 번째라면 취소하지 마', '두 번째 취소해줘']) {
        expect(readAiReservationOrdinal(text)).toBeNull();
        expect(readAiReservationReply(text, 'CANCEL')).not.toBe('confirm');
    }
});

it('does not silently drop malformed requested changes or keep a draft past the slot', () => {
    const now = Date.parse('2030-01-02T10:59:00+09:00');
    const expiresAt = now + 180000;
    expect(readAiReservationAction({ kind: 'UPDATE', time: '25:10', expiresAt }, now)).toBeNull();
    expect(readAiReservationAction({ kind: 'UPDATE', guests: 0, expiresAt }, now)).toBeNull();
    expect(readAiReservationAction({ kind: 'UPDATE', time: '11:00', guests: 3, expiresAt }, now)).toMatchObject({ time: '11:00', guests: 3 });
    const slot = { date: '2030-01-02', time: '11:00', guests: 2, storePublicId: 'f85e019c-cc30-4dcd-a789-ea6e86d9aec5', expiresAt };
    expect(readAiBookingDraft(slot, now).expiresAt).toBe(now + 60000);
    expect(readAiBookingDraft(slot, now + 60000)).toBeNull();
});
