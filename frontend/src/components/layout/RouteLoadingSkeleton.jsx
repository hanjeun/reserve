import { useState } from 'react';
import LoadingStatus from '../common/LoadingStatus';
import { FilledChoicesContext, usesFilledChoices } from '../common/segmentedStyle';
import { PendingMailbox } from '../admin/MailboxSkeleton';
import PropTypes from 'prop-types';
import { useLocation } from 'react-router-dom';
import { getRouteSkeletonKind, normalizeRouteSkeletonPath, resolveRouteSkeletonLocation } from './routeSkeletonKind';
import { usePageSkeletonModule } from './routeSkeletonLoader';
import { useDocumentEntry } from './loadingPresentation';
import { prerenderedGuide } from '../../pages/legal/guideRoutes';

function pendingContent(kind, search) {
    if (kind === 'admin') {
        const params = new URLSearchParams(search);
        const tab = params.get('tab');
        if (tab === 'mailbox' || tab === 'inquiries') return <PendingMailbox inquiries={tab === 'inquiries'} folder={params.get('mailFolder')} />;
    }
    return <div style={{ minHeight: 'calc(100svh - 64px)' }} />;
}

export function RouteSkeletonPreview({ pathname, search = '' }) {
    const location = resolveRouteSkeletonLocation(pathname, search);
    const normalizedPath = location.pathname;
    const kind = getRouteSkeletonKind(normalizedPath);
    const module = usePageSkeletonModule(kind);
    const Skeleton = module?.default;
    return (
        <LoadingStatus as="section" className={`reserve-route-skeleton reserve-route-skeleton--${kind}`} aria-label="화면을 불러오는 중" aria-busy="true">
            <div aria-hidden="true" inert>
                <FilledChoicesContext.Provider value={usesFilledChoices(normalizedPath)}>
                    {Skeleton
                        ? <Skeleton kind={kind} pathname={normalizedPath} search={location.search} />
                        : pendingContent(kind, location.search)}
                </FilledChoicesContext.Provider>
            </div>
        </LoadingStatus>
    );
}
RouteSkeletonPreview.propTypes = { pathname: PropTypes.string.isRequired, search: PropTypes.string };

export default function RouteLoadingSkeleton() {
    const { pathname, search } = useLocation();
    const documentEntry = useDocumentEntry();
    const path = normalizeRouteSkeletonPath(pathname);
    // 인증 대기와 지연 로딩 사이에도 같은 공개 본문을 유지해요. 다른 경로에서는 재사용하지 않아요.
    const [guide] = useState(() => documentEntry ? prerenderedGuide(path) : null);
    if (documentEntry && guide?.pathname === path) {
        return <div data-prerendered-guide={path} ref={host => {
            if (host && host.firstElementChild !== guide.article) host.replaceChildren(guide.article);
        }} />;
    }
    return <RouteSkeletonPreview pathname={pathname} search={search} />;
}
