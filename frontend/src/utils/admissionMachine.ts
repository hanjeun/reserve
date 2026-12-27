import { assign, initialTransition, setup, transition } from 'xstate';
import type { AdmissionState } from './admissionPollingCoordinator';

export type ReservationStep = 'lookup' | 'join' | 'status' | 'cancel';
export type ServiceStep = 'restore' | 'needed' | 'join' | 'verify' | 'poll' | 'cancel';

type AdmissionEvent =
    | { type: 'REQUEST'; step: ReservationStep | ServiceStep }
    | { type: 'RESULT'; state: AdmissionState | null; deadline: number }
    | { type: 'FAIL' }
    | { type: 'INTERRUPT' }
    | { type: 'CONTINUE'; now: number }
    | { type: 'STOP' };

const begin = { target: 'checking', actions: 'remember' } as const;

// 네트워크와 시간은 훅에서 처리한다. 상태 전이에 입장권·요청 번호·계정 정보는 보관하지 않는다.
function buildMachine() {
    return setup({
        types: {
            context: {} as { step: ReservationStep | ServiceStep | null; deadline: number; failures: number },
            events: {} as AdmissionEvent,
        },
        actions: {
            remember: assign({ step: ({ event }) => event.type === 'REQUEST' ? event.step : null, deadline: 0 }),
            accepted: assign({ step: null, failures: 0, deadline: ({ event }) => event.type === 'RESULT' ? event.deadline : 0 }),
        },
    }).createMachine({
        id: 'admission',
        context: { step: null, failures: 0, deadline: 0 },
        initial: 'ready',
        on: { STOP: '.finished' },
        states: {
            ready: { on: { REQUEST: begin } },
            checking: {
                on: {
                    // 공통 입장의 조회만 취소 요청으로 대체할 수 있다.
                    REQUEST: { ...begin, guard: ({ context, event }) => event.step === 'cancel'
                        && ['poll', 'needed', 'restore', 'verify'].includes(context.step ?? '') },
                    INTERRUPT: { target: 'ready', actions: assign({ step: null }) },
                    FAIL: { target: 'failed', actions: assign({ failures: ({ context }) => context.failures + 1 }) },
                    RESULT: [
                        { guard: ({ event }) => event.state === 'WAITING', target: 'waiting', actions: 'accepted' },
                        { guard: ({ event }) => event.state === 'ADMITTED', target: 'admitted', actions: 'accepted' },
                        { target: 'ready', actions: 'accepted' },
                    ],
                },
            },
            waiting: { on: { REQUEST: begin } },
            admitted: {
                on: {
                    REQUEST: begin,
                    CONTINUE: { target: 'finished', guard: ({ context, event }) => Number.isSafeInteger(context.deadline)
                        && Number.isSafeInteger(event.now) && event.now >= 0 && event.now < context.deadline },
                },
            },
            failed: { on: { REQUEST: begin } },
            finished: { type: 'final' },
        },
    });
}

const machine = /*#__PURE__*/buildMachine();

export function createAdmissionLifecycle() {
    let [snapshot] = initialTransition(machine);
    const send = (event: AdmissionEvent) => {
        if (snapshot.status !== 'active' || !snapshot.can(event)) return false;
        [snapshot] = transition(machine, snapshot, event);
        return true;
    };
    return {
        get busy() { return snapshot.matches('checking'); },
        get step() { return snapshot.matches('checking') ? snapshot.context.step : null; },
        get failures() { return snapshot.context.failures; },
        start: (step: ReservationStep | ServiceStep) => send({ type: 'REQUEST', step }),
        accept: (state: AdmissionState | null, deadline = 0) => send({ type: 'RESULT', state, deadline }),
        fail: () => send({ type: 'FAIL' }),
        interrupt: () => send({ type: 'INTERRUPT' }),
        confirm: (now: number) => send({ type: 'CONTINUE', now }),
        stop: () => send({ type: 'STOP' }),
    };
}
