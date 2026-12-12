export const canReplyToMessage = message => Number.isSafeInteger(message?.id) && message.id > 0
    && !message.pending && !message.retracted && !message.expired && !message.hidden;

export function chatReplyText(message) {
    if (!message) return '이전 메시지';
    if (!canReplyToMessage(message)) return '볼 수 없는 메시지';
    return message.content?.trim() || (message.imageUrl ? '사진' : message.fileUrl ? '파일' : '메시지');
}
