import { expect, it } from 'vitest';
import { persistableAiTurn } from './localAiHistory';

it('keeps only a neutral history placeholder for personal lookups', () => {
    const turn = { id: 'private-fixture', createdAt: 1, question: '내 대기 순서는?', answer: {
        message: '가게 · 대기 3번째', privateData: true,
        reservations: [{ storeName: '가게', time: '11:00' }],
    } };
    expect(persistableAiTurn(turn)).toEqual({ id: turn.id, createdAt: turn.createdAt, question: '내 정보 조회',
        answer: { privateData: true, message: '내 정보는 다시 조회할 수 있어요.' }, standalone: true });
});

it('drops device actions and unread counts even if a private flag is missing', () => {
    for (const kind of ['change', 'read', 'unread']) {
        const stored = persistableAiTurn({ id: 'controls', createdAt: 1, question: '내 설정 보여줘',
            answer: { message: '사용자별 정보', controls: { kind } } });
        expect(stored.question).toBe('내 정보 조회');
        expect(stored.answer).toEqual({ privateData: true, message: '내 정보는 다시 조회할 수 있어요.' });
    }
});

it('keeps the public reply without persisting the temporary reservation link or a stale badge', () => {
    const turn = { id: 'public-fixture', createdAt: 1, question: '11시로 예약해줘', answer: {
        message: '예약 조건을 확인할 수 있어요.', bookingDraft: { time: '11:00' },
        stores: [{ name: '가게', verifiedBusiness: true }],
    } };
    expect(persistableAiTurn(turn).answer).toEqual({ message: turn.answer.message, stores: [{ name: '가게' }] });
});
