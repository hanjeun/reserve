import { colors, fontSize, fontWeight } from '../../styles/tokens';
import { DEFAULT_GUIDE_PATH, GUIDE_TITLES, type GuideGroup, type GuidePath } from './guideRoutes';
import guideSections from './guideSections.json';

export { DEFAULT_GUIDE_PATH, type GuideGroup, type GuidePath } from './guideRoutes';

function publicSections(group: GuideGroup) {
    return Object.entries(guideSections[group]).map(([id, { title }]) => ({ id, title }));
}

export const GUIDE_PAGES = {
    '/guide/user': {
        title: GUIDE_TITLES['/guide/user'],
        description: '가게 찾기와 예약, 웨이팅·QR, 피드·댓글·좋아요 이용 방법을 안내해요.',
        sections: publicSections('user'),
    },
    '/guide/business': {
        title: GUIDE_TITLES['/guide/business'],
        description: '가게 운영과 예약·웨이팅, 고객 문의와 AI 문의 응대 미리보기를 안내해요.',
        sections: publicSections('business'),
    },
    '/guide/common': {
        title: GUIDE_TITLES['/guide/common'],
        description: '계정과 검색, 문의하기와 서비스 정책을 확인하는 방법을 안내해요.',
        sections: publicSections('common'),
    },
} satisfies Record<GuidePath, { title: string; description: string; sections: { id: string; title: string }[] }>;

export const guidePageForPath = (pathname: string) => {
    const path = pathname === '/operation-guide' ? DEFAULT_GUIDE_PATH : pathname;
    return Object.hasOwn(GUIDE_PAGES, path) ? GUIDE_PAGES[path as GuidePath] : undefined;
};

export const guideStyles = {
    header: { marginBottom: 32 },
    title: { marginBottom: 12 },
    description: { marginBottom: 0 },
    navigation: { display: 'flex', flexWrap: 'wrap', gap: '8px 16px', marginBottom: 32, paddingBottom: 16, borderBottom: '1px solid ' + colors.border.light },
    navigationItem: { display: 'inline-flex', alignItems: 'center', minHeight: 44, fontSize: fontSize.sm, fontWeight: fontWeight.semibold },
    section: { marginBottom: 32 },
    sectionTitle: { margin: '0 0 12px', color: colors.text.primary, fontSize: fontSize.lg, fontWeight: fontWeight.bold, lineHeight: 1.5 },
    body: { fontSize: fontSize.base, color: colors.text.secondary, lineHeight: 1.8 },
    paragraph: { margin: '0 0 12px' },
    links: { display: 'flex', flexWrap: 'wrap', gap: '4px 16px' },
    link: { display: 'inline-flex', alignItems: 'center', gap: 6, minHeight: 44, fontSize: fontSize.sm,
        fontWeight: fontWeight.semibold },
} as const;
