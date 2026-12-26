import { createActor } from 'xstate';
import { getShortestPaths } from 'xstate/graph';
import { expect, it } from 'vitest';
import { checkedWatch, matchesWatchRequest, watchRequest } from '../../utils/assistantWatchContract';
import { createWatchFlow, watchMachine } from './assistantWatchMachine';

const id = 'ea42f6f9-6a3c-4f39-8254-8b34f2601610';
const other = 'ea42f6f9-6a3c-4f39-8254-8b34f2601611';
const windowData = { id, name: '가상 가게', date: '2030-04-23', from: '19:00', until: '20:00', guests: 2,
    expiresAt: Date.parse('2030-04-23T10:00:00Z') };
const view = state => ({ ...windowData, state,
    ...(['SUBMITTING', 'PENDING', 'CONFIRMED'].includes(state) && { time: '19:30' }) });
const idle = { type: 'READ', view: { state: 'IDLE' } };
const review = { type: 'REVIEW' };
const edit = { type: 'EDIT' };
const apply = { type: 'APPLY' };
const approve = { type: 'APPROVE', id };
const consent = { type: 'CONSENT', ready: true };
const stop = { type: 'STOP', id };
const events = [
    idle, review, edit, apply, consent, { ...consent, ready: false }, { type: 'BACK' }, approve, stop, { ...stop, id: other },
    { type: 'READ_FAILED' }, { type: 'UNCERTAIN' }, { type: 'LOGOUT' },
    ...['WAITING', 'SUBMITTING', 'PENDING', 'CONFIRMED', 'CANCELLED', 'EXPIRED', 'STOPPED', 'CHECK_RESULT']
        .flatMap(state => [{ type: 'READ', view: view(state) }, { type: 'RECEIPT', view: view(state) }]),
];

it('상태 그래프의 모든 도달 경로에서 동의 전 신청과 다른 요청의 중지를 차단해요', () => {
    const paths = getShortestPaths(watchMachine, { events });
    const visited = new Set();
    for (const { steps, state } of paths) {
        const actor = createActor(watchMachine).start();
        for (const { event } of steps) {
            if (event.type !== 'xstate.init') actor.send(event);
        }
        const actual = actor.getSnapshot();
        expect(actual.value).toEqual(state.value);
        expect(actual.context).toEqual(state.context);
        expect(actual.can(approve)).toBe(actual.matches('ready'));
        expect(actual.can(stop)).toBe(actual.matches('waiting'));
        expect(actual.can({ ...stop, id: other })).toBe(false);
        visited.add(actual.value);
        actor.stop();
    }
    expect(visited).toEqual(new Set(Object.keys(watchMachine.states)));
});

it('수정 중에는 이전 동의를 무시하고 조건을 다시 검토한 뒤 새 동의가 있어야 해요', () => {
    const flow = createWatchFlow();
    flow.start();
    for (const event of [idle, review, consent, edit, idle]) flow.send(event);
    expect(flow.snapshot().value).toBe('editing');
    expect(flow.send(consent)).toBe(false);
    expect(flow.send(approve)).toBe(false);
    expect(flow.send(apply)).toBe(true);
    expect(flow.send(approve)).toBe(false);
    expect(flow.send(consent)).toBe(true);
    expect(flow.send(edit)).toBe(true);
    flow.send({ type: 'READ', view: view('WAITING') });
    expect(flow.send(apply)).toBe(false);
    expect(flow.send(approve)).toBe(false);
    expect(flow.send(stop)).toBe(true);
});

it('조건을 편집해도 최초 만료 시각과 가게·회원·방문일·무료 신청 범위를 지켜요', () => {
    const date = '2099-10-31';
    const watch = { date, from: '19:00', until: '20:00', guests: 2 };
    const task = { kind: 'watch', watch, storePublicId: other, expiresAt: Date.parse(date + 'T21:00:00+09:00') };
    const body = watchRequest(task, { name: '가상 가게', storeId: 21 }, 4, undefined, { ...watch, until: '22:00', guests: 3 });
    expect(body.expiresAt).toBe(Date.parse(date + 'T20:00:00+09:00'));
    expect(matchesWatchRequest(task, 4, body.id, body)).toBe(true);
    for (const update of [{ memberId: 5 }, { publicId: id }, { date: '2099-11-01' }, { guests: 21 },
        { expiresAt: task.expiresAt }, { applyOnceWithoutDeposit: false }, { until: '19:30' }]) {
        expect(matchesWatchRequest(task, 4, body.id, { ...body, ...update })).toBe(false);
    }
});

it('승인·중지 중 과거 조회가 도착해도 쓰기를 반복하지 않고 중지 경합은 서버 결과를 따라요', () => {
    const flow = createWatchFlow();
    flow.start();
    for (const event of [idle, review, consent]) flow.send(event);
    flow.send({ ...consent, ready: false });
    expect(flow.send(approve)).toBe(false);
    flow.send(consent);
    expect(flow.send(approve)).toBe(true);
    flow.send(idle);
    expect(flow.send(approve)).toBe(false);
    flow.send({ type: 'RECEIPT', view: view('WAITING') });
    expect(flow.send(stop)).toBe(true);
    flow.send({ type: 'READ', view: view('WAITING') });
    expect(flow.send(stop)).toBe(false);
    flow.send({ type: 'RECEIPT', view: view('SUBMITTING') });
    expect(flow.snapshot().value).toBe('submitting');
    expect(flow.send(stop)).toBe(false);
    flow.send({ type: 'READ', view: view('PENDING') });
    expect(flow.snapshot().value).toBe('result');
    flow.send({ type: 'LOGOUT' });
    expect(flow.send({ type: 'READ', view: view('WAITING') })).toBe(false);
    expect(flow.snapshot().context.id).toBeNull();
});

it('다른 신청의 응답은 결과로 채택하지 않아요', () => {
    const flow = createWatchFlow();
    flow.start();
    for (const event of [idle, review, consent, approve]) flow.send(event);
    flow.send({ type: 'RECEIPT', view: { ...view('CONFIRMED'), id: other } });
    expect(flow.snapshot().value).toBe('unknown');
    expect(flow.send(approve)).toBe(false);
    expect(flow.send(review)).toBe(false);
});

it.each([
    { id: other }, { guests: 3 }, { time: '20:00' }, { time: null }, { time: '19:30:01' }, { from: '18:00' },
    { state: 'PAID' }, { name: '다른 가게' }, { expiresAt: 8640000000000001 }, { date: '2030-02-30' },
])('요청과 맞지 않는 응답을 성공으로 표시하지 않아요 %o', change => {
    expect(() => checkedWatch({ ...view('CONFIRMED'), ...change }, id, windowData)).toThrow();
});

it('서버의 분 단위 시각을 처리하면서 응답의 추가 정보는 남기지 않아요', () => {
    const data = checkedWatch({ ...view('CONFIRMED'), from: '19:00:00', until: '20:00:00', time: '19:30:00',
        legalConsent: { conditionsAccepted: true }, customer: '비공개' }, id, windowData);
    expect(data).toEqual(view('CONFIRMED'));
});
