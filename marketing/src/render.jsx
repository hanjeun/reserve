import { renderToStaticMarkup } from 'react-dom/server';
import Home, { homeAnimationStyles } from './home';
import Footer from './Footer';
import { faqCollapseStyles } from './home/sections/FaqSection';
import { LockOutlined, UserOutlined } from '../../frontend/src/components/common/icons';
import { colors, heights, fontWeight } from '../../frontend/src/styles/tokens';

function headerMarkup() {
    return <header className="marketing-header" style={{
        backgroundColor: colors.background.paper, display: 'flex',
        justifyContent: 'space-between', alignItems: 'center', position: 'sticky', boxSizing: 'border-box',
        padding: 'env(safe-area-inset-top, 0px) max(24px, env(safe-area-inset-right, 0px)) 0 max(24px, env(safe-area-inset-left, 0px))',
        top: 'var(--marketing-toolbar-top, 0px)', zIndex: 1000, borderBottom: `1px solid ${colors.border.light}`,
        height: 'var(--marketing-header-height)',
    }}>
        <a href="/" data-scroll-top style={{ fontSize: 22, fontWeight: fontWeight.heavy, color: colors.primary.main,
            letterSpacing: '-0.8px', textDecoration: 'none' }}>RESERVE</a>
        <nav aria-label="계정" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <a data-app-path="/login" className="reserve-header-search" aria-label="로그인" title="로그인"><LockOutlined aria-hidden="true" /></a>
            <a data-app-path="/signup" className="reserve-header-search" aria-label="회원가입" title="회원가입"><UserOutlined aria-hidden="true" /></a>
        </nav>
    </header>;
}

export function renderPage({ heroVideo } = {}) {
    return {
        desktop: renderToStaticMarkup(<Home heroVideo={heroVideo} />),
        mobile: renderToStaticMarkup(<Home isMobile heroVideo={heroVideo} />),
        header: renderToStaticMarkup(headerMarkup()),
        footer: renderToStaticMarkup(<Footer />),
        css: [`:root { --marketing-header-height: calc(${heights.header} + env(safe-area-inset-top, 0px)); }`, homeAnimationStyles, faqCollapseStyles].join('\n'),
    };
}
