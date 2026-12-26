import PropTypes from 'prop-types';
import Bone from '../common/Bone';
import IconToolSkeleton from '../common/IconToolSkeleton';
import LoadingStatus from '../common/LoadingStatus';
import { SegmentedControlSkeleton } from '../layout/routeSkeletonParts';
import { hasAdminAccess, hasOwnerAccess, USER_ROLES } from '../../constants/roles';
import useAuthStore from '../../store/useAuthStore';
import ConversationListSkeleton from './ConversationListSkeleton';
import { conversationFilters } from './conversationFilters';
import MessengerFooter from './MessengerFooter';
import MessengerThreadSkeleton from './MessengerThreadSkeleton';

const ignore = () => {};
export default function MessengerPanelSkeleton({ view, thread = false }: { view: 'home' | 'conversations' | 'settings'; thread?: boolean }) {
    const role = useAuthStore(state => state.user?.role);
    const hasInbox = hasOwnerAccess(role) || hasAdminAccess(role);
    if (thread) return <div className="reserve-messenger reserve-messenger--panel has-thread reserve-messenger-panel-skeleton">
        <LoadingStatus className="reserve-messenger-thread" aria-label="메신저를 불러오는 중" aria-busy="true">
            <header className="reserve-messenger-thread-heading"><Bone width={42} height={42} borderRadius="50%" /><Bone width="45%" height={18} /></header>
            <div className="reserve-messenger-thread-body"><MessengerThreadSkeleton /></div>
            <div className="reserve-messenger-composer-wrap" aria-hidden="true">
                <div className="reserve-chat-composer reserve-messenger-composer reserve-chat-composer--compact">
                    <div className="reserve-chat-compose-layout">
                        <div className="reserve-chat-compose-start"><IconToolSkeleton /></div>
                        <div className="reserve-chat-compose-entry reserve-chat-composer-text-skeleton"><Bone width="65%" /></div>
                        <div className="reserve-chat-composer-toolbar reserve-chat-compose-end"><IconToolSkeleton /></div>
                    </div>
                </div>
            </div>
        </LoadingStatus>
    </div>;
    if (view === 'conversations') return <div className="reserve-messenger reserve-messenger--panel reserve-messenger-panel-skeleton">
        <LoadingStatus className="reserve-messenger-list" aria-label="메신저를 불러오는 중" aria-busy="true">
            <header className="reserve-messenger-list-heading" aria-hidden="true">
                <Bone width={48} height={24} />
                <div className="reserve-messenger-list-actions">
                    <IconToolSkeleton kind="navigation" /><IconToolSkeleton /><IconToolSkeleton />
                </div>
            </header>
            <div className="reserve-messenger-list-filters">
                <SegmentedControlSkeleton options={conversationFilters(hasInbox, role === USER_ROLES.BUSINESS)} value="all" />
            </div>
            <div className="reserve-messenger-list-scroll"><ConversationListSkeleton /></div>
            <MessengerFooter view={view} disabled onChange={ignore} />
        </LoadingStatus>
    </div>;
    return <div className="reserve-messenger reserve-messenger--panel is-home reserve-messenger-panel-skeleton">
        <LoadingStatus className={view === 'home' ? 'reserve-messenger-home' : 'reserve-messenger-settings'} aria-label="메신저를 불러오는 중" aria-busy="true">
            {view === 'home' ? <>
                <Bone height={200} borderRadius={0} />
                <div className="reserve-messenger-home-scroll">
                    <div className="reserve-messenger-welcome">
                        <div className="reserve-messenger-welcome-sender"><Bone width={40} height={40} borderRadius="50%" /><Bone width="50%" height={16} /></div>
                        <div className="reserve-messenger-panel-skeleton-copy"><Bone width="90%" height={14} /><Bone height={44} borderRadius={12} /></div>
                    </div>
                </div>
            </> : <>
                <div className="reserve-messenger-settings-heading"><Bone width="35%" height={24} /></div>
                <div className="reserve-messenger-settings-scroll">
                    <div className="reserve-messenger-settings-profile"><Bone width={64} height={64} borderRadius="50%" /><Bone width="50%" height={16} /><Bone width="75%" height={12} /></div>
                    <div className="reserve-messenger-panel-skeleton-copy"><Bone height={18} /><Bone height={18} /><Bone height={18} /></div>
                </div>
            </>}
        </LoadingStatus>
        <MessengerFooter view={view} disabled onChange={ignore} />
    </div>;
}
MessengerPanelSkeleton.propTypes = { view: PropTypes.oneOf(['home', 'conversations', 'settings']).isRequired, thread: PropTypes.bool };
