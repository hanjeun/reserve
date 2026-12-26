type ReplyTarget = {
    id: number;
    pending?: boolean;
    retracted?: boolean;
    expired?: boolean;
    hidden?: boolean;
    content?: string | null;
    imageUrl?: string | null;
    fileUrl?: string | null;
};

export const canReplyToMessage = (message?: ReplyTarget | null) => (Number.isSafeInteger as (id: unknown) => id is number)(message?.id) && message.id > 0
    && !message.pending && !message.retracted && !message.expired && !message.hidden;

export function chatReplyText(message?: ReplyTarget | null) {
    if (!message) return '이전 메시지';
    if (!canReplyToMessage(message)) return '볼 수 없는 메시지';
    return message.content?.trim() || (message.imageUrl ? '사진' : message.fileUrl ? '파일' : '메시지');
}
