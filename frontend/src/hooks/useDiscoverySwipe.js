import { useLayoutEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { DISCOVERY_NAV_ITEMS, isDiscoveryRootPath } from '../constants/discovery';
import { discoveryPath, discoveryTabDestination, rememberDiscoveryLocation } from '../utils/discoveryNavigation';
import { bindDiscoverySwipe } from '../utils/bindDiscoverySwipe';
import { clearRouteEntryMotion } from '../components/layout/routeEntryMotion';

const paths = DISCOVERY_NAV_ITEMS.map(item => item.to);

export default function useDiscoverySwipe(contentRef, viewportRef) {
    const location = useLocation();
    const navigate = useNavigate();
    const suppressClickUntil = useRef(0);
    const [neighbor, setNeighbor] = useState(null);

    useLayoutEffect(() => {
        const content = contentRef.current;
        if (!content || !isDiscoveryRootPath(location.pathname, location.search)) return undefined;
        const index = paths.indexOf(discoveryPath(location.pathname));
        const nav = content.previousElementSibling?.matches('.reserve-discovery-top-nav') ? content.previousElementSibling : null;
        const footer = content.parentElement?.querySelector(':scope > .reserve-app-footer');
        return bindDiscoverySwipe({
            content, footer, nav, items: paths, index, viewport: viewportRef, suppressClickUntil,
            tab: i => nav?.querySelector(`[data-discovery-tab="${paths[i]}"]`),
            preview: next => {
                if (!next) { setNeighbor(null); return; }
                const top = content.getBoundingClientRect().top;
                const visibleTop = Math.max(0, top, nav?.getBoundingClientRect().bottom ?? 0);
                setNeighbor({ origin: location, location: discoveryTabDestination(next.destination), side: next.side,
                    container: content, top: visibleTop - top, visibleTop });
            },
            select: destination => {
                rememberDiscoveryLocation(location, { left: window.scrollX, top: window.scrollY });
                navigate(discoveryTabDestination(destination), { state: { reserveRouteMotion: 'swipe-settled' } });
            },
            onDrag: () => clearRouteEntryMotion(content),
        });
    }, [contentRef, viewportRef, location, navigate]);
    return neighbor?.origin === location ? neighbor : null;
}
