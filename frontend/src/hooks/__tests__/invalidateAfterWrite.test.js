import { beforeEach, describe, expect, it } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import {
    adKeys, adminKeys, favoriteKeys, memberKeys, reservationKeys, reviewKeys, storeKeys,
} from '../queryKeys';
import { feedKeys } from '../feedQueries';
import {
    invalidateAdData,
    invalidateAdminData,
    invalidateFavoriteData,
    invalidateReservationData,
    invalidateReviewData,
    invalidateStoreData,
} from '../invalidateAfterWrite';

// 화면에 떠 있을 수 있는 캐시를 대표 키로 하나씩 채워 두고,
// 쓰기 한 건 뒤에 어떤 캐시가 stale 로 표시되는지만 본다(실제 재조회는 관심사가 아니다).
const SEEDED = {
    memberPlan:       memberKeys.plan(9, 1),
    storeList:        storeKeys.list({ page: 0 }),
    storeDetail:      storeKeys.detail(7),
    storeMy:          storeKeys.my(),
    storeStatistics:  storeKeys.statistics(7, '30d'),
    reservationMy:    reservationKeys.my(),
    reservationManage: reservationKeys.managePage({ page: 0 }),
    reservationCalendar: reservationKeys.calendar(7, '2026-09'),
    personalSpace: reservationKeys.personalSpace(9, 1, 7, '2026-09-15'),
    reviewByStore:    reviewKeys.byStore(7),
    favoriteMy:       favoriteKeys.my(),
    favoriteStatus:   favoriteKeys.status(7),
    adMy:             adKeys.my(),
    adAdmin:          [...adKeys.admin(), 0, ''],
    adActive:         adKeys.active('BANNER'),
    adminMembers:     [...adminKeys.members(), 0, ''],
    adminTrash:       [...adminKeys.trash(), 'ALL'],
    adminDashboard:   adminKeys.dashboardStats(),
    adminFeed:        feedKeys.report(9),
    feedLatest:       feedKeys.list({ page: 0, favoriteOnly: false }),
    feedFavorites:    feedKeys.list({ page: 0, favoriteOnly: true }),
    feedDetail:       feedKeys.detail(9),
};

let queryClient;

const invalidatedNames = () => Object.entries(SEEDED)
    .filter(([, key]) => queryClient.getQueryState(key)?.isInvalidated)
    .map(([name]) => name)
    .sort();

beforeEach(() => {
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    Object.values(SEEDED).forEach((key) => queryClient.setQueryData(key, { seeded: true }));
});

describe('쓰기 후 캐시 무효화 규칙', () => {
    it('찜 토글은 즐겨찾기와 피드 목록을 갱신하며 개별 하트·게시물 상세는 유지한다', async () => {
        await invalidateFavoriteData(queryClient);
        expect(invalidatedNames()).toEqual(['favoriteMy', 'feedFavorites', 'feedLatest']);
    });

    it('리뷰 쓰기는 가게 별점·즐겨찾기 카드·내 예약의 리뷰 버튼을 무효화한다', async () => {
        await invalidateReviewData(queryClient);
        expect(invalidatedNames()).toEqual([
            'favoriteMy', 'reservationMy',
            'storeDetail', 'storeList', 'storeMy', 'storeStatistics',
        ]);
    });

    it('예약 상태 변경은 모든 예약 목록·달력과 사업자 통계를 무효화한다', async () => {
        await invalidateReservationData(queryClient);
        expect(invalidatedNames()).toEqual([
            'personalSpace', 'reservationCalendar', 'reservationManage', 'reservationMy', 'storeStatistics',
        ]);
    });

    it('가게 등록·수정·영업 종료는 연결된 피드와 가게·즐겨찾기·광고 캐시를 갱신한다', async () => {
        await invalidateStoreData(queryClient);
        expect(invalidatedNames()).toEqual([
            'adActive', 'adAdmin', 'adMy', 'favoriteMy', 'favoriteStatus',
            'feedDetail', 'feedFavorites', 'feedLatest', 'memberPlan', 'personalSpace',
            'storeDetail', 'storeList', 'storeMy', 'storeStatistics',
        ]);
    });

    it('광고 변경은 모든 광고 목록과 통계의 광고 요약을 무효화한다', async () => {
        await invalidateAdData(queryClient);
        expect(invalidatedNames()).toEqual(['adActive', 'adAdmin', 'adMy', 'storeStatistics']);
    });

    it('관리자 제재·복원은 관리자 캐시와 피드의 현재 공개 상태를 함께 갱신한다', async () => {
        await invalidateAdminData(queryClient);
        expect(invalidatedNames()).toEqual(['adminDashboard', 'adminFeed', 'adminMembers', 'adminTrash', 'feedDetail', 'feedFavorites', 'feedLatest']);
    });
});
