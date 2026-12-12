// TanStack Query 키 팩토리 — 계층 구조로 invalidation 범위 제어
// 예: queryClient.invalidateQueries({ queryKey: reservationKeys.all() })
//     → 'reservations'로 시작하는 모든 쿼리 무효화

// 쓰기 뒤 무엇을 무효화할지는 invalidateAfterWrite.js 에 모아 두었다. 새 mutation 은 거기서 고를 것.

export const storeKeys = {
    all:    () => ['stores'],
    list:   (params) => ['stores', 'list', params],
    regions: ()      => ['stores', 'regions'],
    detail: (id)     => ['stores', 'detail', id],
    my:     ()       => ['stores', 'my'],
    // 사업자 통계 탭 — 가게와 기간이 모두 바뀌면 다른 응답이라 둘 다 키에 들어간다.
    statistics: (storeId, range) => ['stores', 'statistics', storeId, range],
    statisticsAll: () => ['stores', 'statistics'],
    comparison: (memberId, revision, range) => [...storeKeys.statisticsAll(), 'comparison', memberId, revision, range],
};

export const benefitKeys = {
    all: () => ['public-promotions'],
    list: params => ['public-promotions', 'list', params],
    detail: id => ['public-promotions', 'detail', id],
};

export const reservationKeys = {
    all:    () => ['reservations'],
    my:     () => ['reservations', 'my'],
    myPage: (params) => ['reservations', 'my', params],
    manage: () => ['reservations', 'manage'],
    personalSpaces: () => ['reservations', 'personal-space'],
    personalSpace: (memberId, session, storeId, date) => [...reservationKeys.personalSpaces(), memberId, session, storeId, date],
    customers: (ownerId, session) => [...reservationKeys.manage(), 'customers', ownerId, session],
    managePage: (params) => ['reservations', 'manage', 'owned', params],
    noShowMembers: (ownerId, storeId, params) => [...reservationKeys.manage(), 'no-show-members', ownerId, storeId, params],
    qrToken: (id) => ['reservations', 'qrToken', id],
    availability: (storeId, date, reservationId) => ['reservations', 'availability', storeId, date, reservationId],
    consent: (member, revision, storeId) => ['reservation-consent', member, revision, storeId],
    // 달력 — 달을 넘길 때마다 다른 응답이므로 month 가 키에 들어가야 한다.
    // 그래야 뒤로 갔을 때 캐시에서 즉시 그려지고, 같은 달을 두 번 안 부른다.
    calendar: (storeId, month) => ['reservations', 'calendar', storeId, month],
};

export const memberKeys = {
    me: () => ['member', 'me'],
    plans: () => ['member', 'plan'],
    plan: (memberId, revision) => [...memberKeys.plans(), memberId, revision],
};

// 광고 도메인 — 사업자 본인 광고 목록 / 관리자 전체 광고 목록 / 공개 활성 광고(런딩 위젯, 유형별)
export const adKeys = {
    all:   () => ['ads'],
    // params를 생략한 키는 모든 내 광고 페이지를 한 번에 무효화하는 prefix다.
    my:    (params) => params ? ['ads', 'my', params] : ['ads', 'my'],
    admin: () => ['ads', 'admin'],
    active: (type) => ['ads', 'active', type],
};

// 리뷰 목록은 가게별 공개 조회와 로그인 회원의 작성 내역을 구분한다.
export const reviewKeys = {
    all:      () => ['reviews'],
    byStore:  (storeId) => ['reviews', 'store', storeId],
    storePages: (storeId) => [...reviewKeys.byStore(storeId), 'page'],
    mine(memberId, page) {
        const key = ['reviews', 'mine'];
        if (memberId == null) return key;
        return page == null ? [...key, memberId] : [...key, memberId, page];
    },
};

// 즐겨찾기 — 목록 + 개별 가게 찜 여부
export const favoriteKeys = {
    all:    () => ['favorites'],
    my:     () => ['favorites', 'my'],
    status: (storeId) => ['favorites', 'status', storeId],
};

// 관리자 패널 — 회원/가게/전체예약/휴지통/감사로그/메일함/사업자인증/광고(adKeys.admin과 별개로 관리)
export const adminKeys = {
    all:                  () => ['admin'],
    reportQueue:          () => ['admin', 'report-queue'],
    members:             () => ['admin', 'members'],
    stores:               () => ['admin', 'stores'],
    reservations:         () => ['admin', 'reservations'],
    trash:                () => ['admin', 'trash'],
    auditLogs:            () => ['admin', 'auditLogs'],
    sentMails:            () => ['admin', 'sentMails'],
    receivedInquiries:    () => ['admin', 'receivedInquiries'],
    mailPhotos:          (received, id) => ['admin', 'mailPhotos', received, id],
    businessVerifications: () => ['admin', 'businessVerifications'],
    dashboardStats:       () => ['admin', 'dashboardStats'],
    chatRooms:            () => ['admin', 'chatRooms'],
    chatRoom:             (id) => ['admin', 'chatRoom', id],
    chatWaiting:          () => ['admin', 'chatWaiting'],
    chatReports:          (status = 'ALL') => ['admin', 'chatReports', status],
    chatReportContext:    (id) => ['admin', 'chatReportContext', id],
    paymentOperations:    () => ['admin', 'paymentOperations'],
};

// 통합 메신저. 고객지원·가게 문의·사장님 받은 문의는 권한과 목록 캐시를 분리한다.
export const chatKeys = {
    all:           () => ['chat'],
    my:     () => ['chat', 'my'],
    conversations: () => ['chat', 'conversations'],
    inbox:         () => ['chat', 'store-inbox'],
    adminInbox:    () => ['chat', 'admin-support-inbox'],
    thread:        (key) => ['chat', 'thread', key],
    unread:        () => ['chat', 'unread'],
    notifications: (before, announcementBefore) => announcementBefore == null ? ['chat', 'notifications', before]
        : ['chat', 'notifications', before, announcementBefore],
    // 채팅 첫 안내 — scope: 'support' | 'store:{id}'. 설정 화면과 손님 메신저가 같은 키를 쓴다.
    storeAiKnowledge: (session, storeId) => ['chat', 'store-ai-knowledge', session, storeId],
    intro:         (scope) => ['chat', 'intro', scope],
};

// 지역 대표 사진은 서버가 공공누리 제1유형만 선별한 시도 단위 카탈로그다.
export const tourismKeys = {
    regionPhotos: (regions) => ['tourism', 'region-photos', [...regions]],
    catalog: () => ['tourism', 'region-photo-catalog'],
};
