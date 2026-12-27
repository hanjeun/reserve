import * as z from 'zod/mini';
import { normalizeStorePublicId } from './storePublicAddress';
import { validWatchWindow } from './assistantWatchContract';
import type { WatchTask } from './assistantWatchContract';

type WatchInput = Pick<WatchTask, 'watch' | 'expiresAt' | 'storePublicId'>;
type Store = {
    publicId: string; reservationEnabled: boolean; bookingType: string;
    noShowDeposit: number | null; maxCapacityPerSlot: number;
};

const slot = z.object({
    time: z.string().check(z.regex(/^([01]\d|2[0-3]):[0-5]\d$/)),
    available: z.boolean(),
    remainingCapacity: z.nullable(z.int().check(z.nonnegative())),
});
const batch = z.array(slot).check(z.maxLength(1440));

export function checkVacancy(task: WatchInput, store: Store, slots: readonly unknown[], now: number) {
    if (!validWatchWindow(task?.watch) || !Number.isSafeInteger(task.expiresAt) || !Number.isFinite(now)
        || now >= task.expiresAt || !task.storePublicId || normalizeStorePublicId(store?.publicId) !== task.storePublicId
        || store.reservationEnabled !== true || store.bookingType === 'DAY' || store.noShowDeposit !== 0) return 'blocked';
    const { date, from, until, guests } = task.watch;
    if (Date.parse(date + 'T' + until + ':00+09:00') <= now) return 'expired';
    if (store.maxCapacityPerSlot > 0 && store.maxCapacityPerSlot < guests) return 'blocked';
    const validated = batch.safeParse(slots);
    if (!validated.success || new Set(validated.data.map(value => value.time)).size !== slots.length) return 'unknown';
    const times = validated.data
        .filter(({ time, available, remainingCapacity }) => available && time >= from && time < until
            && (remainingCapacity === null || remainingCapacity >= guests)
            && Date.parse(date + 'T' + time + ':00+09:00') > now)
        .map(value => value.time).sort();
    return times[0] ?? 'waiting';
}
