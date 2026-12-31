import { useCallback, useLayoutEffect, useRef } from 'react';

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

export function useConversationConfirmation(confirm, clearDisabled) {
    const current = useRef(null);
    const close = useCallback(() => {
        const request = current.current;
        current.current = null;
        request?.dialog.destroy();
    }, []);
    useLayoutEffect(() => close, [close]);
    useLayoutEffect(() => {
        // 다른 탭에서 비운 대화의 이전 확인창으로 새 메시지를 지우지 않아요.
        if (clearDisabled && current.current?.action === 'clear' && !current.current.running) close();
    }, [clearDisabled, close]);

    const open = (action, options) => {
        if (current.current || (action === 'clear' && clearDisabled)) return;
        const request = { action, running: false };
        request.dialog = confirm({
            ...options,
            onOk: async () => {
                if (current.current !== request || request.running) return;
                request.running = true;
                try { await options.onOk(); }
                catch (error) {
                    // 실패한 경우에만 같은 확인창에서 다시 시도할 수 있어요.
                    request.running = false;
                    throw error;
                }
            },
            afterClose: () => {
                if (current.current === request) current.current = null;
                options.afterClose?.();
            },
        });
        current.current = request;
        return request.dialog;
    };
    return { open, isOpen: () => Boolean(current.current) };
}
