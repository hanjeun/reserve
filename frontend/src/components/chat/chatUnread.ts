// 이전 숫자 응답에는 분리 집계 필드가 없다.
type CountResponse<K extends string> = Partial<Record<K, number>> | (number & Partial<Record<K, never>>) | null | undefined;
type Unread = CountResponse<'messages' | 'notifications'>;
type ReadResult = CountResponse<'changed' | 'unread'>;

const count = (value: unknown) => {
    const number = Number(value);
    return Number.isFinite(number) ? Math.max(0, Math.trunc(number)) : 0;
};

export const chatUnreadCounts = (value: Unread) => ({
    messages: count(value?.messages ?? value),
    notifications: count(value?.notifications),
});

export function afterMessageRead(value: Unread, read: number) {
    const unread = chatUnreadCounts(value);
    const messages = Math.max(0, unread.messages - read);
    return value && typeof value === 'object' ? { ...unread, messages } : messages;
}

export function afterNotificationRead(value: Unread, result: ReadResult) {
    if (value == null) return value;
    if (typeof value !== 'object') return Math.max(0, count(value) - count(result?.changed ?? result));
    const unread = chatUnreadCounts(value);
    const notifications = typeof result?.unread === 'number' ? count(result.unread)
        : Math.max(0, unread.notifications - count(result));
    return { ...unread, notifications };
}
