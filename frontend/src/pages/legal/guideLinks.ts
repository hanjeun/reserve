import { draftPath } from '../drafts/draftWorkspace';
import type { GuideGroup } from './GuidePageMetadata';
import type sections from './guideSections.json';

export type GuideLink = { to: string; label: string };
type GuideLinks = { [K in GuideGroup]: Record<keyof (typeof sections)[K], GuideLink[]> };

export const guideLinks: GuideLinks = {
    user: {
        find: [{ to: '/stores', label: '가게 탐색하기' }, { to: '/search', label: '검색하기' }],
        reservation: [{ to: '/my-reservations', label: '내 예약 확인하기' }],
        waiting: [{ to: '/waiting', label: '웨이팅 가게 찾기' }, { to: '/login', label: '로그인하기' }, { to: '/signup', label: '회원가입하기' }],
        qr: [{ to: '/my-reservations?tab=waiting', label: '내 웨이팅 확인하기' }],
        history: [{ to: '/my-reservations', label: '내 예약 열기' }, { to: '/messages', label: '메시지 확인하기' }],
        feed: [{ to: '/feed', label: '피드 열기' }, { to: draftPath('posts'), label: '피드 임시저장 보기' }, { to: '/feed/notifications', label: '피드 알림 보기' }, { to: '/profile?tab=favorites', label: '찜 모아보기' }],
    },
    business: {
        register: [{ to: '/my-page', label: '사업자 인증 확인하기' }, { to: '/store/register', label: '가게 등록하기' }, { to: '/my-stores', label: '내 가게 관리하기' }],
        edit: [{ to: '/my-stores', label: '가게 수정 열기' }],
        draft: [{ to: draftPath('stores'), label: '가게 임시보관함 열기' }],
        reservation: [{ to: '/business?tab=reservations', label: '예약 관리 열기' }],
        waiting: [{ to: '/business?tab=waiting', label: '웨이팅 명단 열기' }],
        qr: [{ to: '/business?tab=qr-checkin', label: 'QR 체크인 열기' }],
        promotion: [{ to: '/business?tab=ads', label: '광고 관리 열기' }, { to: '/business?tab=chat-intro', label: '채팅 관리 열기' }, { to: '/messages', label: '메시지 확인하기' }],
        ai: [{ to: '/business?tab=ai-support', label: 'AI 문의 응대 미리보기' }],
    },
    common: {
        account: [{ to: '/login', label: '로그인하기' }, { to: '/signup', label: '회원가입하기' }, { to: '/forgot-password', label: '비밀번호 찾기' }, { to: '/my-page', label: '마이페이지 열기' }],
        search: [{ to: '/search', label: '검색 화면 열기' }, { to: '/stores', label: '가게 탐색하기' }],
        help: [{ to: '/stores', label: '문의할 가게 찾기' }, { to: '/messages', label: '메시지 확인하기' }],
        ai: [],
        policy: [{ to: '/terms', label: '서비스 이용약관' }, { to: '/privacy', label: '개인정보 처리방침' }, { to: '/content-sources', label: '콘텐츠 출처·권리 안내' }],
    },
};
