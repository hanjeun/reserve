import { Meta, Outlet, Scripts } from 'react-router';
import { PublicGuideFooter } from '../src/components/layout/FooterContent';

export default function Root() {
    return <html lang="ko">
        <head><meta charSet="utf-8" /><Meta /></head>
        <body><main><Outlet /></main><PublicGuideFooter /><Scripts /></body>
    </html>;
}

export function HydrateFallback() {
    return <Scripts />;
}
