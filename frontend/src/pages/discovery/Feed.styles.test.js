import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import postcss from 'postcss';
import { describe, expect, it } from 'vitest';

const read = file => readFileSync(resolve('src', file), 'utf8');
const stylesheets = ['styles/global/navigation-and-media.css', 'styles/global/feature-surfaces.css', 'styles/global/feed.css']
    .map(file => postcss.parse(read(file)));

// 소스의 배치 계약을 비교하며 브라우저의 픽셀 측정으로 해석하지 않아요.
const styleAtWidth = (selectors, width, initial = {}) => {
    const style = { ...initial };
    for (const stylesheet of stylesheets) stylesheet.walkRules(rule => {
        if (!rule.selectors.some(selector => selectors.includes(selector))) return;
        for (let parent = rule.parent; parent; parent = parent.parent) {
            if (parent.type !== 'atrule' || parent.name !== 'media') continue;
            const min = parent.params.match(/min-width:\s*(\d+)px/);
            const max = parent.params.match(/max-width:\s*(\d+)px/);
            if (min && width < Number(min[1]) || max && width > Number(max[1])) return;
        }
        for (const node of rule.nodes.filter(node => node.type === 'decl')) {
            style[node.prop] = node.value;
            if (node.prop === 'padding') {
                const values = node.value.split(/\s+/);
                style['padding-top'] = values[0];
                style['padding-bottom'] = values[2] || values[0];
            }
        }
    });
    return style;
};

const number = value => Number.parseFloat(value) || 0;
const toolbarOffsets = (style, controlHeight) => {
    const top = number(style['padding-top']);
    const bottom = number(style['padding-bottom']);
    const border = number(style['border-bottom']);
    const height = Math.max(controlHeight + top + bottom + border, number(style['min-height']));
    return {
        controlTop: top + (height - top - bottom - border - controlHeight) / 2,
        contentTop: height + number(style['margin-bottom']),
    };
};

describe('feed directory toolbar alignment source contracts', () => {
    it('프로필의 가게와 찜 탭은 골격과 본문의 여백과 카드 열을 맞춰요', () => {
        for (const width of [320, 402, 575, 576, 768, 1280]) {
            const tabs = styleAtWidth(['.reserve-profile-heading :is(.reserve-profile-tabs, .reserve-feed-note)'], width);
            const favorites = styleAtWidth(['.reserve-profile-favorites'], width);
            const stores = styleAtWidth(['.reserve-profile-stores'], width);
            expect(tabs['margin-inline']).toBe(width <= 575 ? '16px' : '24px');
            expect(favorites['margin-inline']).toBe(tabs['margin-inline']);
            expect(stores['margin-inline']).toBe(tabs['margin-inline']);
            const storeGrid = styleAtWidth(['.rsv-store-grid', '.reserve-profile-stores .rsv-store-grid'], width);
            const favoriteGrid = styleAtWidth(['.rsv-fav-grid', '.reserve-profile-favorites .rsv-fav-grid'], width);
            expect(storeGrid['grid-template-columns']).toBe(favoriteGrid['grid-template-columns']);
        }
    });

    it('글래스 준비와 탭 이동 중에 프로필 머리글의 너비를 유지해요', () => {
        const tab = styleAtWidth(['.reserve-pill-tabs .ant-tabs-tab .ant-tabs-tab-btn'], 402);
        expect(tab['transition-property']).toBe('color');
        for (const file of ['pages/member/PublicProfile.jsx', 'components/feed/FeedSkeleton.jsx']) {
            expect(read(file)).toContain('reserve-profile-stores');
            expect(read(file)).not.toContain('reserve-profile-store-page');
        }
    });

    it('aligns the control row and following content with discovery and waiting at each breakpoint', () => {
        const referencePages = ['pages/store/StoreList.jsx', 'pages/discovery/Waiting.jsx'];
        for (const width of [320, 359, 390, 575, 576, 767, 768, 1280]) {
            const controlHeight = number(styleAtWidth(['.reserve-icon-tool'], width).height);
            expect(controlHeight).toBeGreaterThan(0);
            const feedPage = styleAtWidth(['.reserve-benefits-page', '.reserve-feed-directory'], width);
            const feedToolbar = toolbarOffsets(styleAtWidth(['.reserve-feed-directory-tools'], width), controlHeight);
            for (const file of referencePages) {
                const padding = read(file).match(/<PageContainer[\s\S]*?paddingTop="([^"]+)"[\s\S]*?className="reserve-explore-page"/)?.[1];
                expect(padding).toBeTruthy();
                const page = styleAtWidth(['.reserve-explore-page'], width, { 'padding-top': padding });
                const toolbar = toolbarOffsets(styleAtWidth(['.reserve-explore-filters'], width), controlHeight);
                expect(number(feedPage['padding-top']) + feedToolbar.controlTop).toBe(number(page['padding-top']) + toolbar.controlTop);
                expect(number(feedPage['padding-top']) + feedToolbar.contentTop).toBe(number(page['padding-top']) + toolbar.contentTop);
            }
        }
    });

    it('shares the directory frame and toolbar rules with the loading skeleton', () => {
        for (const file of ['pages/discovery/Feed.jsx', 'components/feed/FeedSkeleton.jsx']) {
            expect(read(file)).toMatch(/className="[^"]*\breserve-feed-directory\b[^"]*"/);
            expect(read(file)).toContain('className="reserve-feed-directory-tools"');
        }
    });

    it('shows one line of linked post copy on narrow screens and keeps the full detail text', () => {
        const summary = ['.reserve-feed-post-text', '.reserve-feed-post-text.is-summary', '.reserve-feed-post-body-link > .reserve-feed-post-text.is-summary'];
        expect(styleAtWidth(summary, 390)).toMatchObject({ display: 'block', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' });
        expect(styleAtWidth(summary, 576)).toMatchObject({ display: '-webkit-box', '-webkit-line-clamp': '6' });
        expect(styleAtWidth(['.reserve-feed-post-text'], 390)['white-space']).toBe('pre-wrap');
    });
});
