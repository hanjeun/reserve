import type guideSections from './guideSections.json';

export type GuideGroup = keyof typeof guideSections;
export type GuidePath = `/guide/${GuideGroup}`;

// 공통 경로와 검색 메타에는 본문 전체가 필요하지 않아요.
export const DEFAULT_GUIDE_PATH = '/guide/common';
export const GUIDE_TITLES = {
    '/guide/user': '사용자 이용안내',
    '/guide/business': '사업자 이용안내',
    '/guide/common': '공통 이용안내',
} satisfies Record<GuidePath, string>;

export function prerenderedGuide(pathname: string) {
    if (!Object.hasOwn(GUIDE_TITLES, pathname) || typeof document === 'undefined') return null;
    const host = document.querySelector<HTMLElement>('#root [data-prerendered-guide]');
    const article = host?.firstElementChild;
    return host?.dataset.prerenderedGuide === pathname && article instanceof HTMLDivElement
        ? { pathname, article } : null;
}
