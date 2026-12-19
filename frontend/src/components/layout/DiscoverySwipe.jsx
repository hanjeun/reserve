import { Suspense, useContext, useLayoutEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import PropTypes from 'prop-types';
import { UNSAFE_NavigationContext } from 'react-router-dom';
import useDiscoverySwipe from '../../hooks/useDiscoverySwipe';
import { discoveryScrollPosition } from '../../utils/discoveryNavigation';
import { DiscoveryPreviewContext } from './discoveryPreviewContext';
import { LoadingPresentationContext } from './loadingPresentation';
import { RouteErrorBoundary } from './AppErrorBoundary';
import FooterContent from './FooterContent';
import DiscoveryRouteSkeleton from './DiscoveryRouteSkeleton';
import BenefitsRouteSkeleton from './BenefitsRouteSkeleton';
import { StoreListRouteSkeleton } from './DiscoveryListRouteSkeletons';
import WaitingRouteSkeleton from '../waiting/WaitingRouteSkeleton';
import FeedRouteSkeleton from '../feed/FeedRouteSkeleton';

const ignoreNavigation = () => {};
const previewLink = (_, label) => <span className="reserve-app-footer-link reserve-text-link">{label}</span>;
const skeletons = { '/': DiscoveryRouteSkeleton, '/stores': StoreListRouteSkeleton,
    '/benefits': BenefitsRouteSkeleton, '/waiting': WaitingRouteSkeleton, '/feed': FeedRouteSkeleton };

/* 좁은 탐색 화면에서만 스와이프 처리기를 불러온다. */
export default function DiscoverySwipe({ contentRef, renderNeighbor }) {
    const viewportRef = useRef(null);
    const neighbor = useDiscoverySwipe(contentRef, viewportRef);
    const navigation = useContext(UNSAFE_NavigationContext);
    // 시연 중 주소 정규화는 현재 탭의 방문 기록을 바꾸지 않아요.
    const previewNavigation = useMemo(() => ({ ...navigation, navigator: { ...navigation.navigator,
        push: ignoreNavigation, replace: ignoreNavigation, go: ignoreNavigation } }), [navigation]);
    useLayoutEffect(() => {
        const viewport = viewportRef.current;
        if (!viewport || !neighbor) return undefined;
        const position = discoveryScrollPosition(neighbor.location)?.top ?? 0;
        const restore = () => { viewport.scrollTop = position; };
        restore();
        if (!position || typeof ResizeObserver !== 'function') return undefined;
        const observer = new ResizeObserver(restore);
        observer.observe(viewport.firstElementChild);
        return () => observer.disconnect();
    }, [neighbor]);

    if (!neighbor) return null;
    const { location, side, top, visibleTop, container } = neighbor;
    const Skeleton = skeletons[location.pathname];
    return createPortal(<div ref={viewportRef} data-discovery-swipe-neighbor={side}
        className="reserve-discovery-swipe-neighbor"
        style={{ top, '--reserve-swipe-visible-top': `${visibleTop}px` }} aria-hidden="true" inert>
        <div className={'reserve-discovery-preview-page' + (location.pathname === '/' ? ' reserve-app-layout--home' : '')}>
            <div>
                <DiscoveryPreviewContext.Provider value={true}>
                    <LoadingPresentationContext.Provider value={null}>
                        <UNSAFE_NavigationContext.Provider value={previewNavigation}>
                            <RouteErrorBoundary key={location.pathname}>
                                <Suspense fallback={<Skeleton {...location} />}>
                                    {renderNeighbor(location)}
                                </Suspense>
                            </RouteErrorBoundary>
                        </UNSAFE_NavigationContext.Provider>
                    </LoadingPresentationContext.Provider>
                </DiscoveryPreviewContext.Provider>
            </div>
            <FooterContent renderLink={previewLink} />
        </div>
    </div>, container);
}
DiscoverySwipe.propTypes = { contentRef: PropTypes.shape({ current: PropTypes.any }).isRequired, renderNeighbor: PropTypes.func.isRequired };
