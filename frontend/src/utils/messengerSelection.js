export const messengerSelectionKey = selection => {
    if (selection?.kind === 'store') return 'store:' + selection.storeId;
    return selection?.roomId && selection.kind !== 'support' ? selection.kind + ':' + selection.roomId : 'support';
};

export const messengerSearchResultKey = selection => selection?.messageId ? 'MESSAGE:' + selection.messageId
    : selection?.roomId ? 'CONVERSATION:' + selection.roomId : 'STORE:' + selection?.storeId;
