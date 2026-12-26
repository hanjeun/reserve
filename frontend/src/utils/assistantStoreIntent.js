const labels = {
    register: '등록할 가게 정보를 확인해 주세요.',
    stores: '수정할 가게와 내용을 확인해 주세요.',
    hours: '가게를 선택하고 운영 일정을 확인해 주세요.',
    closure: '영업 종료 전에 처리할 항목을 확인해요.',
};
const issue = (kind, draft) => ({ kind, message: labels[kind], ...(draft && { storeDraft: Object.freeze(draft) }) });
const dayNames = '월화수목금토일';

function clock(text, inherited) {
    const match = /^(오전|오후|저녁)?(\d{1,2})(?::(\d{2})|시(?:(\d{1,2})분)?)$/.exec(text);
    if (!match) return null;
    let hour = Number(match[2]);
    const minute = Number(match[3] || match[4] || 0);
    const period = match[1] || inherited;
    if (minute > 59 || (period ? hour < 1 || hour > 12 : hour > 23)) return null;
    if (period) hour = hour % 12 + (period === '오전' ? 0 : 12);
    return String(hour).padStart(2, '0') + ':' + String(minute).padStart(2, '0');
}

function schedule(text) {
    const hours = /^(영업시간|운영시간|브레이크타임|휴게시간)(?:을|를|은|는)?(.+?)(?:으로|로)?(?:바꿔|변경|설정|수정)?$/.exec(text);
    if (hours) {
        const field = /^(?:영업|운영)/.test(hours[1]) ? 'times' : 'breakTimes';
        if (field === 'breakTimes' && /^(?:해제|삭제|없애)$/.test(hours[2])) return { field, remove: true };
        const parts = hours[2].replace(/까지$/, '').split(/부터|[~∼–-]/);
        if (parts.length !== 2) return null;
        const start = clock(parts[0]);
        const end = clock(parts[1], /^(오후|저녁)/.exec(parts[0])?.[1]);
        return start && end && start < end ? { field, value: Object.freeze([start, end]) } : null;
    }
    const date = /^(?:임시휴무일?(?:을|은)?)?(\d{4})[년.-](\d{1,2})[월.-](\d{1,2})일?(?:(?:을|은)?(?:임시)?휴무일?)?(?:로)?(추가|해제|설정|지정|삭제)?$/.exec(text);
    if (date && text.includes('휴무')) {
        const value = date[1] + '-' + date[2].padStart(2, '0') + '-' + date[3].padStart(2, '0');
        const day = Date.parse(value + 'T00:00:00Z');
        if (!Number.isFinite(day) || new Date(day).toISOString().slice(0, 10) !== value) return null;
        return { field: 'closedDates', value, remove: ['해제', '삭제'].includes(date[4]) };
    }
    const regular = /^(?:(?:정기)?휴무일?(?:을|은)?)?(?:매주)?([월화수목금토일](?:요일)?(?:[,·와과및][월화수목금토일](?:요일)?){0,6})(?:(?:은|는|을|를)?(?:정기)?휴무일?)?(?:로)?(추가|해제|설정|지정|삭제)?$/.exec(text);
    if (regular && text.includes('휴무')) {
        const days = regular[1].split(/[,·와과및]/).map(day => dayNames.indexOf(day[0]) + 1);
        return { field: 'closedDays', value: Object.freeze([...new Set(days)]), remove: ['해제', '삭제'].includes(regular[2]) };
    }
    return null;
}

// 채팅 원문이나 연락처는 넘기지 않고 확정된 한 가지 작업의 입력값만 추려요.
export function parseAssistantStoreIntent(question) {
    if (typeof question !== 'string' || question.length > 600) return null;
    const normalized = question.normalize('NFKC').trim().replace(/[!.。]+$/, '').replace(/[“”「」]/g, '"');
    const short = normalized.replace(/\s+/g, '');
    if (/[?？@\r\n]|하지마|말고|하지않|할까|안해|안할|그리고|(?:\d[ -]?){9,}/.test(short) || /[\r\n]/.test(normalized)) return null;
    const text = short.replace(/^(?:내|우리)?가게(?:의)?/, '').replace(/(?:해)?(?:줘요?|주세요|줄래요?)$/, '').replace(/해$/, '');
    if (/^(?:영업종료|폐업)(?:전)?(?:조건|준비|검토|가능여부|상태)(?:확인)?$/.test(text)) return issue('closure');
    const operation = schedule(text);
    if (operation) return issue('hours', operation);
    if (/^(?:영업시간|운영시간|정기휴무일?|임시휴무일?|휴게시간|브레이크타임)(?:관리|변경|수정|설정|확인)?$/.test(text)) {
        const field = /^(?:휴게|브레이크)/.test(text) ? 'breakTimes' : text.startsWith('정기') ? 'closedDays'
            : text.startsWith('임시') ? 'closedDates' : 'times';
        return issue('hours', { field });
    }
    const input = normalized.replace(/\s+/g, ' ').replace(/(?:해\s*)?(?:줘요?|주세요|줄래요?)$/, '').trim();
    const registration = /^(?:새\s*)?가게\s*등록\s*[,·:]?\s*(?:이름\s*[:은]?\s*)?["']([^"']{2,50})["'](?:\s*[,·]?\s*업종\s*[:은]?\s*["']([^"']{1,30})["'])?$/.exec(input);
    if (registration?.[1].trim().length >= 2) return issue('register', { field: 'registration',
        value: registration[1].trim(), category: registration[2]?.trim() || '' });
    const info = /^(?:우리\s*|내\s*)?가게\s*(이름|소개)(?:을|를|은|는)?\s*[:=]?\s*["']([^"']{1,500})["']\s*(?:으로|로)?\s*(?:변경|수정|바꿔|설정)$/.exec(input);
    if (info && info[2].trim()) {
        const value = info[2].trim();
        if (info[1] === '이름' && (value.length < 2 || value.length > 50)) return null;
        return issue('stores', { field: info[1] === '이름' ? 'name' : 'description', value });
    }
    if (/^(?:내|우리)?가게(?:정보|이름|소개)(?:변경|수정|편집)$/.test(short.replace(/(?:해)?(?:줘요?|주세요|줄래요?)$/, ''))) {
        return issue('stores', { field: text.startsWith('소개') ? 'description' : 'name' });
    }
    return null;
}
