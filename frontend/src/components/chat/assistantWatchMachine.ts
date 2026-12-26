import { assign, createActor, setup } from 'xstate';
import type { WatchStatus, WatchView } from '../../utils/assistantWatchContract';

type WatchEvent =
    | { type: 'READ'; view: WatchStatus }
    | { type: 'READ_FAILED' }
    | { type: 'REVIEW' }
    | { type: 'EDIT' }
    | { type: 'APPLY' }
    | { type: 'CONSENT'; ready: boolean }
    | { type: 'BACK' }
    | { type: 'APPROVE'; id: string }
    | { type: 'STOP'; id: string }
    | { type: 'RECEIPT'; view: WatchView }
    | { type: 'UNCERTAIN' }
    | { type: 'LOGOUT' };

export const watchLabels: Record<WatchView['state'], string> = {
    WAITING: '빈자리를 확인하고 있어요.',
    SUBMITTING: '예약을 신청하고 있어요. 지금부터는 내 예약에서 확인해 주세요.',
    PENDING: '예약을 신청했어요. 가게의 승인을 기다리고 있어요.',
    CONFIRMED: '예약이 확정됐어요.',
    EXPIRED: '확인 시간이 끝났어요. 신청하지 않았어요.',
    STOPPED: '신청 조건을 확인할 수 없어 자동 신청을 중지했어요.',
    CANCELLED: '자동 신청을 중지했어요.',
    CHECK_RESULT: '신청 결과를 확인하지 못했어요. 다시 신청하기 전에 내 예약을 확인해 주세요.',
};

export const live = (view?: WatchStatus) => view?.state === 'WAITING' || view?.state === 'SUBMITTING';
const reviewing = {
    READ: { guard: 'noActiveWatch' },
    EDIT: 'editing',
    BACK: 'idle',
} as const;

// 쓰기 중 도착한 과거 조회는 버리고, 같은 요청의 응답이나 이후의 재조회로만 결과를 정해요.
const writing = {
    READ: {},
    READ_FAILED: {},
    UNCERTAIN: 'unknown',
    RECEIPT: [
        { guard: 'unrelated', target: 'unknown' },
        { guard: 'waiting', target: 'waiting' },
        { guard: 'submitted', target: 'submitting' },
        { target: 'result' },
    ],
} as const;

export const watchMachine = setup({
    types: { context: {} as { id: string | null }, events: {} as WatchEvent },
    guards: {
        noActiveWatch: ({ event }) => event.type === 'READ' && !live(event.view),
        waiting: ({ event }) => 'view' in event && event.view.state === 'WAITING',
        submitted: ({ event }) => 'view' in event && event.view.state === 'SUBMITTING',
        unrelated: ({ context, event }) => event.type === 'RECEIPT' && event.view.id !== context.id,
    },
    actions: {
        remember: assign({
            id: ({ event }) => event.type === 'READ' && event.view.state !== 'IDLE' ? event.view.id : null,
        }),
        reset: assign({ id: null }),
    },
}).createMachine({
    id: 'reservationWatch',
    initial: 'reading',
    context: { id: null },
    on: {
        LOGOUT: { target: '.ended', actions: 'reset' },
        READ_FAILED: '.unknown',
        READ: [
            { guard: 'waiting', target: '.waiting', actions: 'remember' },
            { guard: 'submitted', target: '.submitting', actions: 'remember' },
            { guard: ({ event }) => event.view.state === 'IDLE', target: '.idle', actions: 'reset' },
            { target: '.result', actions: 'remember' },
        ],
    },
    states: {
        reading: {},
        idle: { on: { REVIEW: 'consent' } },
        editing: { on: { READ: reviewing.READ, APPLY: 'consent', BACK: 'idle' } },
        consent: { on: { ...reviewing, CONSENT: { guard: ({ event }) => event.ready, target: 'ready' } } },
        ready: {
            on: {
                ...reviewing,
                CONSENT: { guard: ({ event }) => !event.ready, target: 'consent' },
                APPROVE: { target: 'starting', actions: assign({ id: ({ event }) => event.id }) },
            },
        },
        starting: { on: writing },
        waiting: { on: { STOP: { guard: ({ event, context }) => event.id === context.id, target: 'stopping' } } },
        stopping: { on: writing },
        submitting: {},
        result: { on: { REVIEW: { target: 'consent', actions: 'reset' } } },
        unknown: {},
        ended: { type: 'final' },
    },
});

// 신청 양식과 대화 하단 상태가 동기적으로 같은 전이를 확인해요. 원문과 동의 내용은 보관하지 않아요.
export function createWatchFlow() {
    const actor = createActor(watchMachine);
    return {
        start: () => actor.start(),
        snapshot: () => actor.getSnapshot(),
        subscribe(listener: () => void) {
            const subscription = actor.subscribe(listener);
            return () => subscription.unsubscribe();
        },
        send(event: WatchEvent) {
            const snapshot = actor.getSnapshot();
            if (snapshot.status !== 'active' || !snapshot.can(event)) return false;
            actor.send(event);
            return true;
        },
    };
}
