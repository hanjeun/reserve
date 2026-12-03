import { useQuery } from '@tanstack/react-query';
import { Navigate, useParams } from 'react-router-dom';
import { Avatar, DataState, PageContainer, PageTitle } from '../../components/common';
import { ArrowLeftOutlined } from '../../components/common/icons';
import IconTool from '../../components/common/IconTool';
import IdentityBadges from '../../components/common/IdentityBadges';
import { getMessengerImageUrl } from '../../components/chat/messengerImages';
import { FeedPageSkeleton } from '../../components/feed/FeedSkeleton';
import useDocumentTitle from '../../hooks/useDocumentTitle';
import useGoBack from '../../hooks/useGoBack';
import { isReadAccessDenied } from '../../hooks/liveUpdateQueries';
import chatService from '../../services/chatService';
import useAuthStore from '../../store/useAuthStore';
import { authorPath } from '../../utils/feed';
import { isMissingRequestError } from '../../utils/listErrorMessage';

export default function ChatParticipantProfile() {
    const { roomId } = useParams();
    const id = Number(roomId);
    const validRoom = /^[1-9]\d*$/.test(roomId) && Number.isSafeInteger(id);
    const viewer = useAuthStore(state => state.isLoggedIn ? state.user?.id : null);
    const revision = useAuthStore(state => state.sessionRevision);
    const goBack = useGoBack('/business');
    useDocumentTitle('프로필');
    const profile = useQuery({ queryKey: ['chat', 'participant-profile', viewer, revision, id],
        queryFn: ({ signal }) => chatService.getStoreInboxProfile(id, signal), enabled: validRoom && Boolean(viewer),
        retry: false, gcTime: 0 });
    if (validRoom && viewer && profile.isPending) return <FeedPageSkeleton kind="feed-author" />;

    const unavailable = !validRoom || !viewer || isReadAccessDenied(profile.error) || isMissingRequestError(profile.error)
        || profile.isSuccess && !profile.data?.name?.trim();
    const person = unavailable || profile.isError ? null : profile.data;
    const publicPath = authorPath(person?.publicId);
    if (publicPath) return <Navigate to={publicPath} replace />;

    return <PageContainer size="md" paddingTop="12px" paddingX="0px" paddingBottom="40px"
        style={{ maxWidth: 640, backgroundColor: 'transparent' }} className="reserve-feed-page" aria-labelledby="chat-profile-title">
        <header className="reserve-feed-heading">
            <IconTool kind="navigation" label="이전 화면으로 돌아가기" icon={<ArrowLeftOutlined aria-hidden="true" />} onClick={goBack} />
            <PageTitle level={1} id="chat-profile-title">프로필</PageTitle>
        </header>
        {person ? <>
            <div className="reserve-feed-profile">
                <Avatar src={getMessengerImageUrl(person.avatarUrl)} size={64} referrerPolicy="no-referrer" />
                <div><h2 className="reserve-identity-name">{person.name}<IdentityBadges badges={person.badges} /></h2></div>
            </div>
            <DataState state="empty" kind="feed" title="이 대화에서 볼 수 있는 프로필 활동이 없어요." />
        </> : <DataState state={unavailable ? 'empty' : 'error'} requestType="detail"
            title="이 대화의 프로필을 볼 수 없어요." error={profile.error}
            onRetry={unavailable ? undefined : profile.refetch} retrying={profile.isFetching} />}
    </PageContainer>;
}
