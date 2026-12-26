import * as z from 'zod/mini';

const minute = /^([01]\d|2[0-3]):[0-5]\d$/;
const clock = z.string().check(z.regex(/^([01]\d|2[0-3]):[0-5]\d(?::00)?$/));
const windowFields = {
    date: z.iso.date(), from: clock, until: clock, guests: z.int().check(z.minimum(1), z.maximum(20)),
};
const windowSchema = z.object(windowFields);
export type WatchWindow = z.infer<typeof windowSchema>;
export type WatchTask = Readonly<{
    kind: 'watch';
    watch: WatchWindow;
    storePublicId: string;
    expiresAt: number;
}>;
export type WatchStore = { name: string; storeId: number };
export type WatchApprovalBody = WatchWindow & WatchStore & {
    id: string;
    memberId: number;
    publicId: string;
    expiresAt: number;
    applyOnceWithoutDeposit: true;
    legalConsent?: unknown;
};

export function validWatchWindow(input: unknown): input is WatchWindow {
    const result = windowSchema.safeParse(input);
    return result.success && minute.test(result.data.from) && minute.test(result.data.until) && result.data.from < result.data.until;
}

export function watchDeadline(task: WatchTask, criteria: WatchWindow = task.watch) {
    // 편집으로 원래 요청의 유효 시간을 늘릴 수 없어요.
    const end = criteria.until < task.watch.until ? criteria.until : task.watch.until;
    return Math.min(task.expiresAt, Date.parse(task.watch.date + 'T' + end + ':00+09:00'));
}

export function watchRequest(task: WatchTask, store: WatchStore, member: number | string, legalConsent?: unknown,
    criteria: WatchWindow = task.watch): WatchApprovalBody {
    const { date, from, until, guests } = criteria;
    return {
        id: crypto.randomUUID(), memberId: Number(member), publicId: task.storePublicId, storeId: store.storeId, name: store.name,
        date, from, until, guests, expiresAt: watchDeadline(task, criteria), applyOnceWithoutDeposit: true, legalConsent,
    };
}

export function matchesWatchRequest(task: WatchTask, member: number | string, id: string, body: WatchApprovalBody) {
    return task.kind === 'watch' && validWatchWindow(body) && body.date === task.watch.date
        && body.publicId === task.storePublicId && body.memberId === Number(member) && body.id === id
        && Number.isSafeInteger(body.storeId) && body.storeId > 0 && body.applyOnceWithoutDeposit === true
        && body.expiresAt === watchDeadline(task, body) && body.expiresAt > Date.now();
}

export const watchClock = (ms: number) => new Intl.DateTimeFormat('ko-KR', {
    hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'Asia/Seoul',
}).format(ms);

const view = z.object({
    ...windowFields, id: z.uuidv4(), name: z.string().check(z.minLength(1), z.maxLength(150)),
    expiresAt: z.int().check(z.positive(), z.maximum(8640000000000000)),
    state: z.enum(['WAITING', 'SUBMITTING', 'PENDING', 'CONFIRMED', 'CANCELLED', 'EXPIRED', 'STOPPED', 'CHECK_RESULT']),
    time: z.nullish(clock),
});
export type WatchView = z.infer<typeof view>;
export type WatchStatus = { state: 'IDLE' } | WatchView;

// 서버의 LocalTime은 초를 포함할 수 있어요. 동의한 분 단위 범위와 같은지 확인해요.
export function checkedWatch(raw: unknown, expectedId?: string, approval?: WatchApprovalBody): WatchStatus {
    if (!expectedId && raw && typeof raw === 'object' && 'state' in raw && raw.state === 'IDLE') return { state: 'IDLE' };
    const result = view.safeParse(raw);
    if (!result.success) throw new Error('Invalid watch response');
    const { date, from, until, guests, id, state, time, name, expiresAt } = result.data;
    const start = from.slice(0, 5);
    const end = until.slice(0, 5);
    const chosen = time?.slice(0, 5);
    if ((expectedId && expectedId !== id) || !name.trim() || start >= end
        || (chosen && (chosen < start || chosen >= end))
        || (!chosen && ['SUBMITTING', 'PENDING', 'CONFIRMED'].includes(state))
        || (approval && (date !== approval.date || guests !== approval.guests || name !== approval.name
            || start !== approval.from || end !== approval.until || expiresAt !== approval.expiresAt))) {
        throw new Error('Mismatched watch result');
    }
    return { ...result.data, from: start, until: end, time: chosen };
}
