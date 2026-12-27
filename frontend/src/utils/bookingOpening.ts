type DateField = { format: (pattern: string) => string } | null | undefined;
type OpeningForm = { bookingOpeningMode?: string; bookingOpeningDate?: DateField;
    bookingOpeningTime?: DateField; bookingOpeningPeriod?: DateField[] | null };
export type BookingOpening = { opensAt: string; from: string; to: string; serverTime?: number };
const format = (value: DateField, pattern: string) => value?.format?.(pattern);

export function bookingOpeningFromForm(values: OpeningForm) {
    if (values.bookingOpeningMode !== 'SCHEDULED') return null;
    const date = format(values.bookingOpeningDate, 'YYYY-MM-DD');
    const time = format(values.bookingOpeningTime, 'HH:mm');
    const from = format(values.bookingOpeningPeriod?.[0], 'YYYY-MM-DD');
    const to = format(values.bookingOpeningPeriod?.[1], 'YYYY-MM-DD');
    return { opensAt: date && time ? `${date}T${time}:00` : null, from, to };
}

export function bookingOpeningTimestamp(opening?: BookingOpening | null) {
    return opening?.opensAt ? Date.parse(`${opening.opensAt}+09:00`) : NaN;
}

export function bookingOpeningDeadline(opening?: BookingOpening | null, observedAt?: number) {
    const opensAt = bookingOpeningTimestamp(opening);
    if (!Number.isFinite(opensAt)) return null;
    const offset = observedAt && opening?.serverTime != null && Number.isFinite(opening.serverTime) ? opening.serverTime - observedAt : 0;
    return opensAt - offset;
}
