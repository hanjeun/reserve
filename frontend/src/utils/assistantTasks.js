import { normalizeStorePublicId } from './storePublicAddress';
import { parseAssistantStoreIntent } from './assistantStoreIntent';

const recent = 30 * 60_000;
const taskLifetime = 10 * 60_000;
const issued = new WeakSet();
const ordinals = ['첫', '두', '세', '네', '다섯'];
const rules = [
    ['joinWaiting', /^(?:이(?:가게|곳)|여기)?(?:웨이팅|대기)(?:을|를)?(?:등록|접수|신청|걸어|참여)(?:해)?$/, '웨이팅 인원과 접수 조건을 확인해 주세요.'],
    ['cancelWaiting', /^(?:내)?(?:웨이팅|대기)(?:을|를)?취소(?:해)?$/, '취소할 웨이팅을 선택해 주세요.'],
    ['history', /^(?:내)?(?:종료된?|끝난|지난|완료된?)?예약(?:내역|기록)(?:을|를)?(?:삭제|지워)(?:해)?$/, '종료된 예약의 내역만 정리할 수 있어요.'],
    ['payment', /^(?:내)?(?:예약금|결제|환불|영수증)(?:내역|현황|상태|예상액|예상금액|예정액|영수증|얼마|금액)?$/, '내 예약에서 결제 정보를 확인해요.'],
    ['review', /^(?:내)?(?:리뷰|후기)(?:쓰기|작성|수정|삭제|관리|목록|내역)?(?:해)?$/, '방문한 예약과 리뷰를 확인해 주세요.'],
    ['favoriteAdd', /^(?:이가게|여기|그가게)?(?:를|을)?(?:찜|즐겨찾기|관심가게)(?:에)?(?:추가|등록)?해$/, '찜에 추가할 가게를 확인해 주세요.'],
    ['favoriteRemove', /^(?:이가게|여기|그가게)?(?:를|을)?(?:찜|즐겨찾기|관심가게)(?:에서)?(?:삭제|해제|취소|빼)(?:해)?$/, '찜에서 뺄 가게를 확인해 주세요.'],
    ['favorites', /^(?:내)?(?:찜한가게|관심가게|즐겨찾기|찜목록|찜)(?:를|을)?(?:비교|분류|정리|모아)(?:해)?$/, '찜한 가게를 종류별로 최대 5곳까지 비교해요.'],
    ['feed', /^(?:내)?(?:피드|게시물|게시글|피드글)(?:를|을)?(?:작성|수정|삭제|쓰기|관리|목록|올려|써)(?:해)?$/, '내 게시물과 작성 화면을 확인해요.'],
    ['support', /^(?:내|고객지원|고객센터)?문의(?:내역|상태|처리상태|진행상황|목록)$/, '내 문의의 처리 상태와 답변을 확인해요.'],
    ['support', /^(?:(?:고객지원|고객센터)(?:에)?문의|(?:고객지원|고객센터)?(?:에)?문의(?:하기|작성|등록|접수|해)(?:해)?)$/, '접수할 문의 내용을 확인해 주세요.'],
    ['promotion', /^(?:우리|내)?(?:가게)?(?:이벤트|홍보)(?:문구|글|초안)(?:를|을)?(?:작성|써|만들어|추천)?(?:해)?$/, '공개할 내용을 먼저 검토해 주세요.'],
    ['register', /^(?:내|새|신규)?가게(?:를)?(?:등록|추가|개설)해$/, '가게 정보와 운영 조건을 입력하고 등록 전에 확인해 주세요.'],
    ['closure', /^(?:내|우리)?가게(?:를)?(?:삭제|영업종료|폐업|폐쇄)(?:해)?$/, '영업 종료 전에 처리할 항목을 먼저 확인해요.'],
    ['hours', /^(?:내|우리)?(?:가게)?(?:영업시간|휴무일?|브레이크타임)(?:관리|수정|변경|설정)(?:해)?$/, '영업 일정을 바꿀 가게를 선택해 주세요.'],
    ['policy', /^(?:내|우리)?(?:가게)?(?:예약정책|예약간격|예약마감|(?:예약)?정원|자동승인|예약자동승인)(?:관리|설정|변경|수정|켜|꺼)?(?:해)?$/, '가게별 예약 정책을 확인해 주세요.'],
    ['stores', /^(?:내|우리|사업자)가게(?:목록|관리|정보|수정|편집|조회|정보변경)?(?:해)?$/, '관리할 가게를 선택해 주세요.'],
    ['comparison', /^(?:내|우리)?(?:여러)?가게(?:별)?(?:예약|방문|통계)?비교(?:해)?$/, '가게별 예약과 방문 완료 건수를 비교해요.'],
    ['analytics', /^(?:내|우리)?(?:가게)?(?:통계|매출|예약률|방문통계|한산한시간대?|운영제안|운영분석|매출분석|예약통계)(?:분석|추천)?(?:해)?$/, '가게의 운영 지표를 확인해요.'],
    ['customers', /^(?:우리가게|내가게|사업자|우리|내|가게)?(?:고객|노쇼|단골|재방문|방문이력)(?:관리|이력|방문이력|목록|분석)?$/, '가게의 고객 기록을 확인해요.'],
    ['businessBooking', /^(?:(?:내가게|우리가게|사업자|가게)예약(?:을)?취소|(?:내가게|우리가게|사업자|가게)?예약(?:을)?(?:관리|승인|확정|거절|방문완료|완료처리))(?:해)?$/, '변경할 예약과 처리 내용을 확인해 주세요.'],
    ['businessWaiting', /^(?:(?:내가게|우리가게|사업자|가게)웨이팅(?:을)?(?:현장)?(?:접수|등록)|(?:내가게|우리가게|사업자|가게)?웨이팅(?:을)?(?:관리|호출|입장(?:처리)?|현장접수|접수관리))(?:해)?$/, '웨이팅 현황과 입장 대상을 확인해 주세요.'],
    ['businessChat', /^(?:내가게|우리가게|사업자|가게)(?:채팅|자동답변|문의분류|AI답변)(?:관리|설정)?(?:해)?$/i, '가게 문의와 답변 설정을 확인해 주세요.'],
    ['news', /^(?:내|우리)?가게소식(?:등록|작성|게시|관리|수정|삭제)(?:해)?$/, '소식을 게시할 가게와 내용을 확인해 주세요.'],
    ['profile', /^(?:내)?프로필(?:수정|설정|관리|변경)(?:해)?$/, '프로필을 직접 확인하고 저장해 주세요.'],
    ['sensitive', /^(?:실제)?(?:결제|환불|송금|계정삭제|탈퇴|비밀번호변경)(?:신청|진행|처리)?해$/, '본인 확인이 필요한 요청이에요. 해당 화면에서 직접 진행해 주세요.'],
];

const operations = {
    businessBooking: [[/승인|확정/, 'approve'], [/완료/, 'complete'], [/거절/, 'reject'], [/취소/, 'cancel']],
    businessWaiting: [[/(?:접수|등록)해?$/, 'create'], [/호출/, 'call'], [/입장/, 'seat']],
    customers: [[/노쇼/, 'noShow'], [/방문|단골/, 'visits']],
    review: [[/쓰기|작성/, 'create'], [/수정/, 'edit'], [/삭제/, 'delete']],
    feed: [[/작성|쓰기|올려|써/, 'create'], [/수정/, 'edit'], [/삭제/, 'delete']],
    support: [[/문의(?:하기|작성|등록|접수|해|$)/, 'create']],
    news: [[/등록|작성|게시/, 'create'], [/수정/, 'edit'], [/삭제/, 'delete']],
    businessChat: [[/자동답변|AI답변/i, 'replies'], [/문의분류/, 'categories']],
};

export function currentTask(task, now = Date.now()) {
    return issued.has(task) && task.expiresAt > now;
}

export function recentResult(turns, question, now, memorySize = 8) {
    const match = /^(?:아까(?:본)?|그중)?([1-5]|첫|두|세|네|다섯)(?:번째|번)(?:가게|곳)/.exec(question.replace(/\s/g, ''));
    if (!match) return undefined;
    const index = Number(match[1]) ? Number(match[1]) - 1 : ordinals.indexOf(match[1]);
    for (const turn of turns.slice(-memorySize).reverse()) {
        const askedAt = turn.askedAt ?? turn.createdAt;
        if (turn.standalone || turn.answer?.privateData || !Number.isFinite(askedAt) || askedAt > now || now - askedAt >= recent) break;
        if (!turn.answer?.stores?.length) continue;
        const publicId = normalizeStorePublicId(turn.answer.stores[index]?.publicId);
        return publicId ? { storePublicId: publicId, conditions: turn.answer.searchContext, source: turn } : null;
    }
    return null;
}

export function planAssistantTask(question, context, now = Date.now()) {
    const text = question.normalize('NFKC').replace(/\s+/g, '').replace(/[!.。]+$/g, '');
    const base = text.replace(/(?:보여|알려|확인해|열어|확인|조회)?(?:줘요?|주세요|줄래요?)?$/, '');
    const period = /^(?:최근|지난)?(7|30|90)일(?:간)?/.exec(base);
    const command = period ? base.slice(period[0].length) : base;
    const issue = (kind, message, storePublicId, watch, storeDraft) => {
        const operation = operations[kind]?.find(([pattern]) => pattern.test(command))?.[1];
        const policyField = kind === 'policy' && Object.entries({
            정원: 'maxCapacityPerSlot', 예약간격: 'reservationSlotMinutes', 예약마감: 'bookingDeadlineHours',
        }).find(([keyword]) => command.includes(keyword))?.[1];
        const task = Object.freeze({ kind, storePublicId, watch, expiresAt: now + taskLifetime,
            ...(operation && { operation }), ...(storeDraft && { storeDraft: Object.freeze(storeDraft) }),
            ...(policyField && { policyField }), ...(period && { range: period[1] + 'd' }),
            ...(kind === 'policy' && /자동승인(?:켜|꺼)$/.test(command) && { approvalEnabled: command.endsWith('켜') }),
            ...(kind === 'promotion' && text.includes('이벤트') && { newsType: 'EVENT' }) });
        issued.add(task);
        return { message, privateData: true, task };
    };
    if (/^(?:자동예약|자동신청|빈자리자동예약|조건부예약)(?:을|를)?(?:중지|취소|종료|상태|현황)(?:해)?$/.test(command)) {
        return { privateData: true, message: '진행 중인 자동 신청은 대화 아래에서 확인하고 중지할 수 있어요. 이미 신청한 예약은 내 예약에서 확인해 주세요.' };
    }
    const watch = /(?:자리|예약|빈시간|취소표).*(?:나면|생기면|뜨면|비면|열리면|가능해지면|자리나면|감시|예약금없는경우만)|(?:조건부예약|자동예약)/.test(text);
    const selection = context && recentResult(context.turns, question, now, context.memorySize);
    const publicId = normalizeStorePublicId(selection?.storePublicId
        || (/그가게|아까본/.test(text) ? context?.selected : context?.current || context?.selected));
    if (watch) {
        const conditions = parseWatch(text, now);
        if (conditions && publicId && selection !== null) {
            return issue('watch', '예약금이 없는 빈자리를 찾아요. 신청 방법과 조건을 확인해 주세요.', publicId, conditions);
        }
        return { privateData: true, message: '빈자리 확인을 시작하지 않았어요. 가게를 연 뒤 대화 기억 범위를 ‘균형’으로 바꾸고 “내일 오후 7시부터 8시 사이에 이 가게 두 자리 나면 예약해줘. 예약금 없는 경우만”처럼 말씀해 주세요.' };
    }
    if (/하지마|안해|안할|말고|할까|[?？]|하지않/.test(text)) return null;
    const intent = parseAssistantStoreIntent(question);
    if (intent) return issue(intent.kind, intent.message, undefined, undefined, intent.storeDraft);
    const found = rules.find(([, pattern]) => pattern.test(command));
    if (!found || (period && !['analytics', 'comparison'].includes(found[0]))) return null;
    const [kind, , message] = found;
    if (['joinWaiting', 'favoriteAdd', 'favoriteRemove'].includes(kind) && !publicId) {
        return { privateData: true, message: '가게를 먼저 선택해 주세요. 대화 기억 범위에서 ‘이번 질문만’을 해제하면 보고 있는 가게를 사용할 수 있어요.' };
    }
    return issue(kind, message, ['joinWaiting', 'favoriteAdd', 'favoriteRemove'].includes(kind) ? publicId : undefined);
}

function parseWatch(text, now) {
    const window = text.replace(/(?:^이(?:가게|곳)(?:에서|에)?)((?:오늘|내일|모레).*)$/, '$1')
        .replace(/(\d시(?:\d{1,2}분)?)[~〜–-]/, '$1부터')
        .replace(/(\d{1,2}):([0-5]\d)/g, '$1시$2분')
        .replace(/(\d시\d{1,2}분)[~〜–-]/, '$1부터');
    const match = /^(오늘|내일|모레)(오전|오후|저녁)?(\d{1,2})시(?:(\d{1,2})분)?부터(오전|오후|저녁)?(\d{1,2})시(?:(\d{1,2})분)?(?:까지|사이(?:에)?)?(?:이|그)?(?:가게|곳)?(?:에서|에)?(한|두|세|네|다섯|\d{1,2})(?:자리|명|인)(?:빈?자리)?(?:가|이)?(?:나면|생기면|비면|뜨면)(?:자동(?:으로)?)?예약해(?:줘요?|주세요)[.,]?예약금(?:없는경우만|없을때만|0원만|0원인경우만|0원일때만)$/.exec(window);
    if (!match) return null;
    const [, day, meridiem, h1, m1, next, h2, m2, party] = match;
    const date = new Date(now + 9 * 3600000 + ['오늘', '내일', '모레'].indexOf(day) * 86400000).toISOString().slice(0, 10);
    const from = readClock(meridiem, +h1, Number(m1 || 0));
    const until = readClock(next || meridiem, +h2, Number(m2 || 0));
    const guests = Number(party) || ['한', '두', '세', '네', '다섯'].indexOf(party) + 1;
    if (!from || !until || from >= until || guests < 1 || guests > 20 || Date.parse(date + 'T' + until + ':00+09:00') <= now) return null;
    return Object.freeze({ date, from, until, guests });
}

function readClock(period, h, m) {
    if (m > 59 || (period ? h < 1 || h > 12 : h < 13 || h > 23)) return null;
    const hour = period ? h % 12 + (period === '오전' ? 0 : 12) : h;
    return String(hour).padStart(2, '0') + ':' + String(m).padStart(2, '0');
}
