type Selection = {
    kind: 'support' | 'store' | 'owner' | 'direct' | 'admin';
    storeId?: number; roomId?: number; messageId?: number;
};

export const messengerSelectionKey = (selection?: Selection | null) => {
    if (selection?.kind === 'store') return 'store:' + selection.storeId;
    return selection?.roomId && selection.kind !== 'support' ? selection.kind + ':' + selection.roomId : 'support';
};

export const messengerSearchResultKey = (selection?: Selection | null) => selection?.messageId ? 'MESSAGE:' + selection.messageId
    : selection?.roomId ? 'CONVERSATION:' + selection.roomId : 'STORE:' + selection?.storeId;
