import { expect, it } from 'vitest';
import * as fc from 'fast-check';
import { checkVacancy } from './assistantVacancy';
import { currentTask, planAssistantTask, recentResult } from './assistantTasks';
import { persistableAiTurn } from './localAiHistory';

const now = Date.parse('2030-04-21T20:00:00Z');
const id = 'ea42f6f9-6a3c-4f39-8254-8b34f2601605';
const sample = '내일 오후 7시부터 8시 사이에 이 가게 두 자리 나면 예약해줘. 예약금 없는 경우만.';
const context = { current: id, turns: [] };
const parse = text => planAssistantTask(text, context, now);
const { task } = parse(sample);
const store = { id: 1, publicId: id, reservationEnabled: true, noShowDeposit: 0 };
const slot = (time = '19:00', remainingCapacity = 2) => ({ available: true, time, remainingCapacity });

it('keeps explicit business actions directional', () => {
    expect(parse('자동 승인 켜줘').task.approvalEnabled).toBe(true);
    expect(parse('자동 승인 꺼줘').task.approvalEnabled).toBe(false);
    expect(parse('자동 승인 설정').task.approvalEnabled).toBeUndefined();
    expect(parse('이벤트 초안').task.newsType).toBe('EVENT');
    expect(parse('가게 등록')).toBeNull();
});

it.each([
    ['내 가게 예약 취소해줘', 'businessBooking', 'cancel'], ['예약 확정해줘', 'businessBooking', 'approve'],
    ['사업자 예약 방문 완료해줘', 'businessBooking', 'complete'], ['우리 가게 예약 거절', 'businessBooking', 'reject'],
    ['웨이팅 현장 접수해줘', 'businessWaiting', 'create'], ['사업자 웨이팅 등록', 'businessWaiting', 'create'],
    ['웨이팅 입장 처리', 'businessWaiting', 'seat'], ['웨이팅 호출해줘', 'businessWaiting', 'call'],
    ['우리 가게 노쇼 관리', 'customers', 'noShow'], ['사업자 방문 이력', 'customers', 'visits'],
    ['리뷰 작성해줘', 'review', 'create'], ['후기 수정', 'review', 'edit'], ['리뷰 삭제', 'review', 'delete'],
])('routes %s to its exact operation', (question, kind, operation) => {
    expect(parse(question)?.task).toMatchObject({ kind, operation });
});

it('separates booking approval, personal waiting, explicit drafts and watch requests', () => {
    expect(parse('내 예약 취소해줘')).toBeNull();
    expect(parse('웨이팅 접수해줘').task.kind).toBe('joinWaiting');
    expect(parse('우리 가게 이름을 "여름 공방"으로 바꿔줘').task.storeDraft).toMatchObject({ field: 'name', value: '여름 공방' });
    expect(parse(sample.replace('예약해줘', '자동으로 예약해줘')).task.watch).toEqual(task.watch);
    expect(parse('이 가게 내일 19:00~20:00 2명 자리 나면 자동 예약해 줘. 예약금 0원일 때만').task.watch).toEqual(task.watch);
    expect(parse('자동 신청 중지해 줘').task).toBeUndefined();
    expect(parse('자동 신청 중지해 줘').message).toContain('중지');
    expect(parse('최근 7일 내 가게 통계').task.range).toBe('7d');
    expect(parse('우리 가게 예약 마감 변경').task.policyField).toBe('bookingDeadlineHours');
    expect(parse('내 가게 소식 작성').task.operation).toBe('create');
    expect(parse('내 가게 자동답변 설정').task.operation).toBe('replies');
    expect(parse('문의 작성해줘').task.operation).toBe('create');
    expect(parse('문의 상태 확인').task.operation).toBeUndefined();
    expect(parse('내 게시물 삭제해줘').task.operation).toBe('delete');
    expect(parse('사업자 웨이팅 호출하지 마')).toBeNull();
});

it.each([
    ['찜한 가게 비교해줘', 'favorites'], ['여기 찜해줘', 'favoriteAdd'], ['찜 해제해줘', 'favoriteRemove'],
    ['내 웨이팅 취소해줘', 'cancelWaiting'], ['이 가게 웨이팅 등록해줘', 'joinWaiting'], ['지난 예약 내역 삭제해줘', 'history'],
    ['예약금 보여줘', 'payment'], ['리뷰 작성해줘', 'review'], ['내 게시물 관리', 'feed'], ['환불해줘', 'sensitive'],
    ['문의 상태 확인', 'support'], ['가게 등록해줘', 'register'], ['내 가게 수정해줘', 'stores'], ['자동 승인 설정', 'policy'],
    ['가게 영업 종료해줘', 'closure'], ['예약 승인해줘', 'businessBooking'], ['사업자 웨이팅 관리', 'businessWaiting'],
    ['내 가게 통계', 'analytics'], ['한산한 시간대 분석', 'analytics'], ['노쇼 관리', 'customers'], ['가게별 통계 비교', 'comparison'],
    ['가게 자동 답변 관리', 'businessChat'], ['가게 소식 작성', 'news'], ['홍보 문구 작성해줘', 'promotion'], ['휴무일 변경해줘', 'hours'],
])('routes a scoped request %s', (text, kind) => {
    const answer = parse(text);
    expect(answer).toMatchObject({ privateData: true, task: { kind } });
    expect(persistableAiTurn({ question: text, answer }).answer.task).toBeUndefined();
});

it.each(['예약 취소해줘', '웨이팅 취소할까?', '찜 하지마', '내 예약을 보여줘', '피드에서 꽃 찾아줘', '가게 삭제하지 마', 'FAQ에서 환불 검색'])(
    'does not take over unrelated requests or authorize %s', text => expect(parse(text)).toBeNull(),
);

it('keeps the requested KST window, never restores a stored authorization and stops on timeout', () => {
    expect(task.watch).toEqual({ date: '2030-04-23', from: '19:00', until: '20:00', guests: 2 });
    expect(currentTask(task, now)).toBe(true);
    expect(currentTask({ ...task }, now)).toBe(false);
    expect(currentTask(task, now + 600000)).toBe(false);
    expect(planAssistantTask(sample, null, now).task).toBeUndefined();
    for (const text of [sample.replace('오후', ''), sample.replace('두 자리', '0명'), sample.split('.')[0],
        sample.replace('8시', '6시'), sample.replace('해줘', '하지마'), sample.replace('경우만', '경우만?')]) {
        expect(parse(text)?.task).toBeUndefined();
    }
});

it('retains only the last eligible public order and respects context boundaries', () => {
    const list = { createdAt: now - 2000, answer: { stores: [{}, { publicId: id }] } };
    const answer = { createdAt: now, answer: { message: '가게 이용 안내' } };
    const pick = turns => recentResult(turns, '두 번째 가게 예약해줘', now);
    expect(pick([list, answer])?.storePublicId).toBe(id);
    const turns = [list, ...Array(8).fill(answer)];
    expect(recentResult(turns, '두 번째 가게', now, 16)?.storePublicId).toBe(id);
    expect(pick(turns)).toBeNull();
    expect(recentResult([list, answer, answer], '두 번째 가게', now, 2)).toBeNull();
    expect(pick([list, { ...answer, standalone: true }])).toBeNull();
    expect(pick([list, { ...answer, answer: { privateData: true } }])).toBeNull();
    expect(pick([{ ...list, createdAt: now - 1800000 }])).toBeNull();
});

it('cannot accept an unknown, ambiguous or expired offer', () => {
    expect(checkVacancy(task, store, [slot('19:30'), slot('19:10')], now)).toBe('19:10');
    expect(checkVacancy(task, store, [slot('20:00'), slot('18:30')], now)).toBe('waiting');
    expect(checkVacancy(task, store, [slot(), slot()], now)).toBe('unknown');
    expect(checkVacancy(task, store, [{ available: true, time: '19:00' }], now)).toBe('unknown');
    expect(checkVacancy(task, store, [slot('19:30', null)], now)).toBe('19:30');
    expect(checkVacancy(task, store, [slot()], now + 600000)).toBe('blocked');
    expect(checkVacancy(task, { ...store, publicId: null }, [slot()], now)).toBe('blocked');
});

it('checks generated seat counts, deposits and interval boundaries with a reproducible seed', () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: 1439 }), fc.integer({ min: 0, max: 20 }),
        fc.constantFrom(0, 1, 10000, null, undefined, '0'), (minute, capacity, noShowDeposit) => {
            const time = [Math.floor(minute / 60), minute % 60].map(n => String(n).padStart(2, '0')).join(':');
            const result = checkVacancy(task, { ...store, noShowDeposit }, [slot(time, capacity)], now);
            expect(result === time).toBe(noShowDeposit === 0 && capacity >= 2 && minute >= 1140 && minute < 1200);
        }), { numRuns: 1000, seed: 51601 });
});
