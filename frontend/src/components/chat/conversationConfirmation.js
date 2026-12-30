export function conversationConfirmation(leave, ai = false) {
    const scope = ai ? '이 브라우저에서' : '내 계정에서';
    const result = leave
        ? '대화 내용이 삭제되고 목록에서 채팅방이 사라져요.'
        : '대화 내용만 삭제하고 채팅방은 그대로 둬요.';
    return {
        title: leave ? '채팅방에서 나갈까요?' : ai ? 'AI 대화 내용을 삭제할까요?' : '대화 내용을 삭제할까요?',
        content: `${scope} ${result} 삭제한 내용은 복구할 수 없어요.${ai ? '' : ' 상대방의 대화는 그대로 남아요.'}`,
        okText: leave ? '나가기' : '삭제',
        okButtonProps: { danger: true },
        focusable: { autoFocusButton: 'cancel' },
    };
}
