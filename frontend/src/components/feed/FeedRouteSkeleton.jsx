import PropTypes from 'prop-types';
import { useContext } from 'react';
import { QueryClientContext } from '@tanstack/react-query';
import { FeedNotificationsPageSkeleton, FeedPageSkeleton } from './FeedSkeleton';
import useAuthStore from '../../store/useAuthStore';
import { feedKeys } from '../../hooks/feedQueries';
import { feedRegion, FEED_DIRECTORY_VIEWS, profileTabs } from '../../utils/feed';
import { interactionKeys } from '../../hooks/feedInteractionQueries';
import { normalizePublicId } from '../../utils/publicAddress';
import { resolveViewMode } from '../../utils/viewMode';

export default function FeedRouteSkeleton({ pathname, search = '' }) {
    const detail = pathname.startsWith('/feed/posts/');
    const ownProfile = ['/profile', '/my-activity', '/my-favorites'].includes(pathname);
    const profile = ownProfile || pathname.startsWith('/profile/') || pathname.startsWith('/feed/u/');
    const signedIn = useAuthStore((state) => Boolean(state.user));
    const canReadProfile = useAuthStore(state => Boolean(state.user && state.isLoggedIn && !state.isLoggingOut));
    // 부트 셸은 조회를 시작하지 않고 현재 세션에서 이미 확인한 탭만 그려요.
    const client = useContext(QueryClientContext);
    const config = client?.getQueryData(feedKeys.config());
    const cachedProfile = ownProfile && canReadProfile ? client?.getQueryData(feedKeys.profile()) : undefined;
    const interactions = client?.getQueryData(interactionKeys.config());
    const params = new URLSearchParams(search);
    const profileTab = pathname === '/my-favorites' ? 'favorites' : params.get('tab');
    const view = FEED_DIRECTORY_VIEWS.some(item => item.value === params.get('view')) ? params.get('view') : 'all';
    if (pathname === '/feed/notifications') return <FeedNotificationsPageSkeleton enabled={interactions?.notificationsEnabled !== false} />;
    return (
        <FeedPageSkeleton
            kind={detail ? 'feed-detail' : profile ? 'feed-author' : 'feed'}
            postId={detail ? normalizePublicId(pathname.split('/')[3]) : undefined}
            signedIn={signedIn}
            authPending={!client}
            enabled={config?.enabled !== false}
            notificationsEnabled={interactions?.notificationsEnabled !== false}
            ownView={view === 'mine' || view === 'drafts'}
            ownProfile={ownProfile}
            profileTabs={cachedProfile === undefined ? undefined : profileTabs(cachedProfile, { own: true, owner: true, enabled: config?.enabled })}
            profileTab={profileTab === 'favorites' && !ownProfile ? undefined : profileTab ?? undefined}
            profileList={(profileTab === 'favorites' ? resolveViewMode(pathname, params, 'cards') : params.get('view')) === 'list'}
            profileFilter={profileTab === 'favorites' ? Boolean(interactions?.enabled || interactions?.newsEnabled) : Boolean(normalizePublicId(params.get('store')))}
            view={view}
            region={feedRegion(params.get('region')) || ''}
        />
    );
}
FeedRouteSkeleton.propTypes = { pathname: PropTypes.string.isRequired, search: PropTypes.string };
