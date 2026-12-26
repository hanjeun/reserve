const filters = [
    { value: 'all', label: '전체' },
    { value: 'my', label: '내 문의' },
    { value: 'received', label: '받은 문의' },
    { value: 'unread', label: '안 읽음' },
];

const replyFilters = [
    { value: 'AI_ANSWERED', label: 'AI가 답변한 문의' },
    { value: 'NEEDS_REPLY', label: '답변이 필요한 문의' },
];

export const conversationFilters = (hasInbox: boolean, canOwnStores = false) => {
    const common = hasInbox ? filters : filters.filter(option => option.value !== 'received');
    return canOwnStores ? [...common, ...replyFilters] : common;
};

export const isStoreReplyFilter = (value?: string | null) => replyFilters.some(option => option.value === value);
