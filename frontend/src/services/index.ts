export type Id = number | string;
export type MemberRole = 'USER' | 'BUSINESS' | 'ADMIN';
export type PageParams = { page?: number; size?: number };
export type Page<T> = {
    content: T[];
    page?: { number: number; totalPages: number; totalElements: number; size?: number };
    last?: boolean; totalPages?: number; totalElements?: number;
};
export type MemberBadges = { administrator: boolean; verifiedBusiness: boolean; pro: boolean };

export { default as storeService } from './storeService';
export { default as noticeService } from './noticeService';
export { default as reservationService } from './reservationService';
export { default as reviewService } from './reviewService';
export { default as memberService } from './memberService';
export { default as paymentService } from './paymentService';
export { default as businessService } from './businessService';
export { default as favoriteService } from './favoriteService';
export { default as adService } from './adService';
export { default as chatService } from './chatService';
export { default as tourismService } from './tourismService';
export { default as holidayService } from './holidayService';
