import { colors } from '../../../frontend/src/styles/tokens/index.js';
export { default as FAQS } from './publicFaq.json';

export const STORE_DATA = [
    {
        name: '모던 필라테스 스튜디오',
        category: '필라테스',
        rating: 4.9,
        reviewCount: 128,
        img: '/images/pilates.jpg',
    },
    {
        name: '청담 헤어살롱 료',
        category: '헤어',
        rating: 4.8,
        reviewCount: 94,
        img: '/images/hair.jpg',
    },
];

export const RESERVATION_DATA = [
    {
        storeName: '모던 필라테스 스튜디오',
        img: '/images/pilates.jpg',
        date: '2026-03-15', time: '19:00', guestCount: 2, amount: 50000,
        statusLabel: '예약 확정', statusColor: colors.primary.main,
        actionLabel: '취소', actionVariant: 'ghost-sm-danger',
    },
    {
        storeName: '청담 헤어살롱 료',
        img: '/images/hair.jpg',
        date: '2026-03-22', time: '20:00', guestCount: 4, amount: 80000,
        statusLabel: '이용 완료', statusColor: colors.success.main,
        actionLabel: '리뷰 쓰기', actionVariant: 'ghost-sm-primary',
    },
];
