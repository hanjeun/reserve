/* global __RESERVE_SEASON_STYLES__, __RESERVE_SEASON_SCRIPT__ */
import Hangul from 'hangul-js';
import { installMarketingTyping } from './src/typing';
import { installFaqMotion } from './src/faq';
import { installMarketingScroll } from './src/scroll';
import { installMarketingScenes } from './src/scenes';
import { installServicePreviews } from './src/servicePreviews';
import { installMarketingBackdrop } from './src/backdrop';
import { installMarketingTooltips } from './src/tooltips';
import { installMarketingViewport } from './src/viewport';
import { getSeasonEffect } from '../frontend/src/components/common/seasonal-preview/seasonEffect';
import { watchCopyrightYear } from '../frontend/src/utils/copyrightYear';

document.documentElement.classList.add('js');
// 소개 페이지는 빌드 시 만든 푸터를 브라우저에서 다시 렌더링하지 않아요.
const yearLabel = document.querySelector('[data-copyright-year]');
if (yearLabel) watchCopyrightYear(year => { yearLabel.textContent = year; });
const theme = window.matchMedia('(prefers-color-scheme: dark)');
const updateTheme = () => { document.documentElement.dataset.theme = theme.matches ? 'dark' : 'light'; };
updateTheme();
theme.addEventListener('change', updateTheme);

const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
const viewport = installMarketingViewport(document);
const previews = installServicePreviews(document, viewport.setEditing);
let seasonRequested = false;
const loadSeason = () => {
    if (seasonRequested || motion.matches) return;
    seasonRequested = true;
    motion.removeEventListener('change', loadSeason);
    const styles = document.createElement('link');
    styles.rel = 'stylesheet';
    styles.href = __RESERVE_SEASON_STYLES__;
    styles.addEventListener('load', () => {
        const script = document.createElement('script');
        script.type = 'module';
        script.src = __RESERVE_SEASON_SCRIPT__;
        document.head.append(script);
    }, { once: true });
    document.head.append(styles);
};
if (getSeasonEffect()) {
    motion.addEventListener('change', loadSeason);
    if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(loadSeason, { timeout: 1500 });
    else window.setTimeout(loadSeason, 150);
}
installFaqMotion(document, motion);
installMarketingTyping(document, motion, Hangul, previews.preparePaint);
installMarketingScroll(document, motion, viewport.leaveEditing);
installMarketingScenes(document, motion, previews.progress);
installMarketingBackdrop(document, motion);
installMarketingTooltips(document);

if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver(entries => {
        for (const entry of entries) if (entry.isIntersecting) entry.target.classList.add('rv');
    }, { threshold: 0.1 });
    document.querySelectorAll('.reveal').forEach(node => observer.observe(node));
} else document.querySelectorAll('.reveal').forEach(node => node.classList.add('rv'));

document.addEventListener('click', event => {
    const like = event.target.closest('[data-demo-like]');
    if (like) like.setAttribute('aria-pressed', String(like.getAttribute('aria-pressed') !== 'true'));
    const step = event.target.closest('[data-demo-delta]');
    if (step && !step.disabled) {
        let control = step.parentElement;
        while (control && !control.querySelector('[data-demo-count]')) control = control.parentElement;
        const output = control?.querySelector('[data-demo-count]');
        if (!output) return;
        const next = Math.max(1, Number.parseInt(output.textContent, 10) + Number(step.dataset.demoDelta));
        output.textContent = `${next}명`;
        control.querySelector('[data-demo-delta="-1"]').disabled = next === 1;
    }
});
