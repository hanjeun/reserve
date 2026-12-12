import PropTypes from 'prop-types';
import { Link } from 'react-router-dom';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Avatar, Button, DataState } from '../common';
import IconTool from '../common/IconTool';
import Bone from '../common/Bone';
import IconToolSkeleton from '../common/IconToolSkeleton';
import LoadingStatus from '../common/LoadingStatus';
import { HeartFilled, HeartOutlined, SyncOutlined } from '../common/icons';
import { currentSession, isCurrentSession } from '../../api/sessionScope';
import { useFeedInteractions } from '../../hooks/feedInteractionQueries';
import useMessage from '../../hooks/useMessage';
import feedService from '../../services/feedService';
import { isReadAccessDenied } from '../../hooks/liveUpdateQueries';
import { authorPath, feedTotal } from '../../utils/feed';

const keys = (epoch, ...rest) => ['feed', 'profile-favorites', epoch, ...rest];

export function ProfileHeart({ publicId, initiallySaved }) {
    const { epoch } = currentSession();
    const { message } = useMessage();
    const client = useQueryClient();
    const policy = useFeedInteractions();
    const enabled = policy.data?.enabled === true && !isReadAccessDenied(policy.error);
    const key = keys(epoch, 'saved', publicId);
    const saved = useQuery({ queryKey: key, queryFn: ({ signal }) => feedService.profileFavorite(publicId, signal),
        enabled: enabled && initiallySaved === undefined, staleTime: 30_000, retry: false });
    const change = useMutation({
        mutationFn: ({ liked, session }) => feedService.setProfileFavorite(publicId, liked, session.signal),
        onSuccess: (value, { session }) => {
            if (!isCurrentSession(session.epoch)) return;
            client.setQueryData(key, value);
            return client.invalidateQueries({ queryKey: keys(epoch, 'list') });
        },
        onError: (error, { session }) => { if (isCurrentSession(session.epoch)) message.error(error.message || '좋아요를 저장하지 못했어요.'); },
    });
    if (!enabled || initiallySaved === undefined && isReadAccessDenied(saved.error)) return null;
    if (initiallySaved === undefined && saved.isError && saved.data === undefined) {
        return <IconTool label="프로필 좋아요 상태 다시 확인" icon={<SyncOutlined aria-hidden="true" />}
            loading={saved.isFetching} onClick={() => saved.refetch()} />;
    }
    const value = initiallySaved ?? saved.data;
    const liked = value === true;
    return <IconTool label={liked ? '프로필 좋아요 취소' : '프로필 좋아요'} active={liked}
        disabled={value === undefined} loading={change.isPending}
        icon={liked ? <HeartFilled aria-hidden="true" style={{ color: 'var(--c-error)' }} /> : <HeartOutlined aria-hidden="true" />}
        onClick={() => change.mutate({ liked: !liked, session: currentSession() })} />;
}
ProfileHeart.propTypes = { publicId: PropTypes.string.isRequired, initiallySaved: PropTypes.bool };

export default function FavoriteProfiles({ view, showEmpty }) {
    const { epoch } = currentSession();
    const list = useInfiniteQuery({ queryKey: keys(epoch, 'list'), initialPageParam: 0,
        queryFn: ({ pageParam, signal }) => feedService.favoriteProfiles(pageParam, signal),
        getNextPageParam: (last, pages) => pages.reduce((n, p) => n + p.content.length, 0) < feedTotal(last) ? pages.length : undefined });
    if (list.isError) return <DataState compact state="error" title="좋아요한 사람을 불러오지 못했어요." error={list.error} onRetry={list.refetch} />;
    const listClass = view === 'list' ? 'reserve-liked-list' : 'rsv-fav-grid';
    const rowClass = view === 'cards' ? 'reserve-liked-profile is-card' : 'reserve-liked-profile';
    if (!list.data) return <LoadingStatus as="section" className="reserve-liked-section" aria-busy="true" aria-label="좋아요한 사람을 불러오는 중">
        {!showEmpty && <h2 aria-hidden="true"><Bone width={38} height={20} /></h2>}
        <div className={listClass} aria-hidden="true">
            {[1, 2, 3, 4].map(key => <div className={rowClass} key={key}>
                <div className="reserve-identity-link">
                    <Bone width={40} height={40} borderRadius="50%" />
                    <Bone width="48%" height={15} />
                </div>
                <IconToolSkeleton kind="navigation" />
            </div>)}
        </div>
    </LoadingStatus>;
    const profiles = list.data.pages.flatMap(page => page.content);
    if (!profiles.length) return showEmpty ? <DataState compact state="empty" kind="favorite" title="아직 좋아요한 사람이 없어요." /> : null;
    return <section className="reserve-liked-section" aria-label="좋아요한 사람">
        {!showEmpty && <h2>사람</h2>}
        <div className={listClass}>
            {profiles.map(profile => <div key={profile.publicId} className={rowClass}>
                <Link to={authorPath(profile.publicId)} className="reserve-identity-link" aria-label={profile.nickname + '의 프로필'}>
                    <Avatar src={profile.avatarUrl} size={40} /><strong>{profile.nickname}</strong>
                </Link>
                <ProfileHeart publicId={profile.publicId} initiallySaved />
            </div>)}
        </div>
        {list.hasNextPage && <Button variant="ghost-sm" loading={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>더 보기</Button>}
    </section>;
}
FavoriteProfiles.propTypes = { view: PropTypes.string.isRequired, showEmpty: PropTypes.bool.isRequired };
