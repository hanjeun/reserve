import type { Id } from '../services';
import type { ReservationQuery } from '../services/reservationService';

// 같은 접두사의 쓰기 후 갱신 범위는 invalidateAfterWrite에서 관리해요.
type KeyId = Id | null | undefined;
type Filters = object | null | undefined;

export const storeKeys = {
    all:    () => ['stores'],
    list:   (params: Filters) => ['stores', 'list', params],
    regions: ()      => ['stores', 'regions'],
    detail: (id: KeyId)     => ['stores', 'detail', id],
    my:     ()       => ['stores', 'my'],
    // 사업자 통계 탭 — 가게와 기간이 모두 바뀌면 다른 응답이라 둘 다 키에 들어간다.
    statistics: (storeId: KeyId, range: string | object) => ['stores', 'statistics', storeId, range],
    statisticsAll: () => ['stores', 'statistics'],
    comparison: (memberId: KeyId, revision: number, range: string | object) => [...storeKeys.statisticsAll(), 'comparison', memberId, revision, range],
};

export const benefitKeys = {
    all: () => ['public-promotions'],
    list: (params: Filters) => ['public-promotions', 'list', params],
    detail: (id: KeyId) => ['public-promotions', 'detail', id],
};

export const reservationKeys = {
    all:    () => ['reservations'],
    my:     () => ['reservations', 'my'],
    myPage: (params: ReservationQuery) => ['reservations', 'my', params] as const,
    manage: () => ['reservations', 'manage'],
    personalSpaces: () => ['reservations', 'personal-space'],
    personalSpace: (memberId: KeyId, session: number, storeId: KeyId, date: string) => [...reservationKeys.personalSpaces(), memberId, session, storeId, date],
    customers: (ownerId: KeyId, session: number) => [...reservationKeys.manage(), 'customers', ownerId, session],
    managePage: (params: ReservationQuery) => ['reservations', 'manage', 'owned', params] as const,
    noShowMembers: (ownerId: KeyId, storeId: KeyId, params: Filters) => [...reservationKeys.manage(), 'no-show-members', ownerId, storeId, params],
    qrToken: (id: KeyId) => ['reservations', 'qrToken', id],
    availability: (storeId: KeyId, date?: string, reservationId?: KeyId) => ['reservations', 'availability', storeId, date, reservationId],
    consent: (member: KeyId, revision: number, storeId: KeyId) => ['reservation-consent', member, revision, storeId],
    // 달력 — 달을 넘길 때마다 다른 응답이므로 month 가 키에 들어가야 한다.
    // 그래야 뒤로 갔을 때 캐시에서 즉시 그려지고, 같은 달을 두 번 안 부른다.
    calendar: (storeId: KeyId, month?: string) => ['reservations', 'calendar', storeId, month],
};

export const memberKeys = {
    me: () => ['member', 'me'],
    plans: () => ['member', 'plan'],
    plan: (memberId: KeyId, revision: number) => [...memberKeys.plans(), memberId, revision],
};

// 광고 도메인 — 사업자 본인 광고 목록 / 관리자 전체 광고 목록 / 공개 활성 광고(런딩 위젯, 유형별)
export const adKeys = {
    all:   () => ['ads'],
    // params를 생략한 키는 모든 내 광고 페이지를 한 번에 무효화하는 prefix다.
    my:    (params?: Filters) => params ? ['ads', 'my', params] : ['ads', 'my'],
    admin: () => ['ads', 'admin'],
    active: (type: string) => ['ads', 'active', type],
};

// 리뷰 목록은 가게별 공개 조회와 로그인 회원의 작성 내역을 구분한다.
export const reviewKeys = {
    all:      () => ['reviews'],
    byStore:  (storeId: KeyId) => ['reviews', 'store', storeId],
    storePages: (storeId: KeyId) => [...reviewKeys.byStore(storeId), 'page'],
    mine(memberId?: KeyId, page?: number) {
        const key = ['reviews', 'mine'];
        if (memberId == null) return key;
        return page == null ? [...key, memberId] : [...key, memberId, page];
    },
};

// 즐겨찾기 — 목록 + 개별 가게 찜 여부
export const favoriteKeys = {
    all:    () => ['favorites'],
    my:     () => ['favorites', 'my'],
    status: (storeId: KeyId) => ['favorites', 'status', storeId],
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
    mailPhotos:          (received: boolean, id: KeyId) => ['admin', 'mailPhotos', received, id],
    mailThreads:         () => ['admin', 'mailThreads'],
    mailThread:          (received: boolean, id: KeyId, ownerId: KeyId) => ['admin', 'mailThreads', received, id, ownerId],
    mailAttachments:     (received: boolean, id: KeyId) => ['admin', 'mailAttachments', received, id],
    businessVerifications: () => ['admin', 'businessVerifications'],
    dashboardStats:       () => ['admin', 'dashboardStats'],
    chatRooms:            () => ['admin', 'chatRooms'],
    chatRoom:             (id: KeyId) => ['admin', 'chatRoom', id],
    chatWaiting:          () => ['admin', 'chatWaiting'],
    chatReports:          (status = 'ALL') => ['admin', 'chatReports', status],
    chatReportContext:    (id: KeyId) => ['admin', 'chatReportContext', id],
    paymentOperations:    () => ['admin', 'paymentOperations'],
};

// 통합 메신저. 고객지원·가게 문의·사장님 받은 문의는 권한과 목록 캐시를 분리한다.
export const chatKeys = {
    all:           () => ['chat'],
    my:     () => ['chat', 'my'],
    conversations: () => ['chat', 'conversations'],
    inbox:         () => ['chat', 'store-inbox'],
    adminInbox:    () => ['chat', 'admin-support-inbox'],
    thread:        (key: string) => ['chat', 'thread', key],
    unread:        () => ['chat', 'unread'],
    notifications: (before?: KeyId, announcementBefore?: KeyId) => announcementBefore == null ? ['chat', 'notifications', before]
        : ['chat', 'notifications', before, announcementBefore],
    // 채팅 첫 안내 — scope: 'support' | 'store:{id}'. 설정 화면과 손님 메신저가 같은 키를 쓴다.
    intro:         (scope: 'support' | `store:${string}` | null) => ['chat', 'intro', scope],
    storeAiKnowledge: (session: number, storeId: KeyId) => ['chat', 'store-ai-knowledge', session, storeId],
};

// 지역 대표 사진은 서버가 공공누리 제1유형만 선별한 시도 단위 카탈로그다.
export const tourismKeys = {
    regionPhotos: (regions: readonly string[]) => ['tourism', 'region-photos', [...regions]],
    catalog: () => ['tourism', 'region-photo-catalog'],
};
