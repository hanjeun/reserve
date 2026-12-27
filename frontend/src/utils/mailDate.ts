const MAIL_DATE = new Intl.DateTimeFormat('ko-KR', {
    timeZone: 'Asia/Seoul', year: 'numeric', month: 'numeric', day: 'numeric',
});
const MAIL_TIME = new Intl.DateTimeFormat('ko-KR', {
    timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

const parseMailDate = (value: string | null | undefined) => {
    if (typeof value !== 'string' || !value) return null;
    const iso = value.trim().replace(' ', 'T');
    // 메일 API에서 오프셋 없이 내려오는 시각은 UTC다.
    const date = new Date(/(?:Z|[+-]\d{2}:?\d{2})$/i.test(iso) ? iso : iso + 'Z');
    return Number.isNaN(date.getTime()) ? null : date;
};

export const formatDate = (dateStr?: string | null) => {
    const date = parseMailDate(dateStr);
    if (!date) return '';
    const diffMs = Date.now() - date.getTime();
    const diffMins = Math.floor(diffMs / 60000);
    const diffHrs = Math.floor(diffMs / 3600000);
    const diffDays = Math.floor(diffMs / 86400000);
    if (diffMins < 1) return '방금 전';
    if (diffMins < 60) return `${diffMins}분 전`;
    if (diffHrs < 24) return `${diffHrs}시간 전`;
    if (diffDays < 7) return `${diffDays}일 전`;
    return MAIL_DATE.format(date).replace(/\.$/, '');
};

export const formatFullDate = (dateStr?: string | null) => {
    const date = parseMailDate(dateStr);
    return date ? MAIL_DATE.format(date) + ' ' + MAIL_TIME.format(date) : '';
};
