import { useSyncExternalStore } from 'react';
import PropTypes from 'prop-types';
import TextLink from '../common/TextLink';
import guideSections from '../../pages/legal/guideSections.json';

const PUBLIC_FAQ = 'https://reserve.it.kr/#section-faq';
const MOBILE_FAQ = 'https://reserve.it.kr/#mobile-section-faq';
const guidePaths = new Map(Object.entries(guideSections).flatMap(([group, sections]) =>
    Object.entries(sections).map(([id, { title }]) => ['/guide/' + group + '#' + id, title])));
// 소개 페이지는 768px까지 모바일용 FAQ 절을 렌더링해요.
const marketingViewport = () => window.matchMedia?.('(max-width: 768px)');
const faqHref = () => marketingViewport()?.matches ? MOBILE_FAQ : PUBLIC_FAQ;
const subscribeViewport = listener => {
    const media = marketingViewport();
    media?.addEventListener('change', listener);
    return () => media?.removeEventListener('change', listener);
};

export default function AiHelpSources({ sources }) {
    const href = useSyncExternalStore(subscribeViewport, faqHref, () => PUBLIC_FAQ);
    const groups = new Map();
    for (const source of sources ?? []) {
        if (typeof source?.title !== 'string') continue;
        const title = source.title.trim();
        if (!title || (source.path !== PUBLIC_FAQ && guidePaths.get(source.path) !== title)) continue;
        const path = source.path;
        if (!groups.has(path)) groups.set(path, new Set());
        groups.get(path).add(title);
    }
    return [...groups].map(([path, titles]) => <TextLink key={path} href={path === PUBLIC_FAQ ? href : path} target="_blank" rel="noopener noreferrer">
        출처 · {[...titles].join(' · ')}
    </TextLink>);
}

AiHelpSources.propTypes = {
    sources: PropTypes.arrayOf(PropTypes.shape({ title: PropTypes.string, path: PropTypes.string })),
};
