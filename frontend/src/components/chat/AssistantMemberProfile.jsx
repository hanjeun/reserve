import { useState } from 'react';
import PropTypes from 'prop-types';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { isResponseUnconfirmed } from '../../utils/errorHandler';
import { feedKeys } from '../../hooks/feedQueries';
import { PublicProfileEditor } from '../member/PublicProfileTab';
import PublicProfileSkeleton from '../member/PublicProfileSkeleton';
import DataState from '../common/DataState';
import { ownProfile, readMemberProfile } from './assistantMemberActions';
import useMemberConfirmation from './useMemberConfirmation';

const audience = { PUBLIC: '전체 공개', MEMBERS: '로그인한 회원만', PRIVATE: '나만 보기' };
const labels = { posts: '게시물', comments: '댓글', stores: '가게', reviews: '리뷰' };
const sameActivity = (a, b) => Boolean(a) === Boolean(b) && Object.keys(labels).every(key => (a?.[key] ?? null) === (b?.[key] ?? null));
const sameProfile = (a, b) => Boolean(a) === Boolean(b)
    && ['publicId', 'editVersion', 'nickname', 'bio', 'visibility', 'avatarUrl', 'avatarSource', 'useAccountAvatar', 'acceptsDirectMessages']
        .every(key => a?.[key] === b?.[key]) && sameActivity(a?.activityVisibility, b?.activityVisibility);

export default function AssistantMemberProfile({ scope }) {
    const { memberId, revision, task, onNavigate } = scope;
    const client = useQueryClient();
    const { ask, current, signal } = useMemberConfirmation(scope);
    const [notice, setNotice] = useState('');
    const queryKey = ['assistant', memberId, revision, 'profile', task.expiresAt];
    const query = useQuery({
        queryKey, queryFn: context => readMemberProfile(scope, context.signal),
        retry: false, gcTime: 0, staleTime: Infinity, refetchOnWindowFocus: false,
    });
    if (query.isPending) return <PublicProfileSkeleton />;
    if (query.error) return <DataState compact state="error" subject="내 프로필" error={query.error} onRetry={query.refetch} />;
    const profile = query.data;
    const guard = {
        current,
        async approve(data, file) {
            if (!current()) return false;
            const approved = await ask({
                title: '프로필을 저장할까요?', okText: '저장',
                content: <div className="sentry-block">
                    <p>{data.nickname} · {audience[data.visibility]}</p>
                    <p>{data.bio || '소개 없음'}</p>
                    {(file || data.resetPhoto) && <p>{file ? '프로필 사진을 변경해요.' : '프로필 사진을 기본 이미지로 바꿔요.'}</p>}
                    {data.activityVisibility && Object.entries(labels).map(([key, label]) =>
                        <p key={key}>{label} · {audience[data.activityVisibility[key]] || '프로필 공개 범위 따르기'}</p>)}
                    {typeof data.acceptsDirectMessages === 'boolean' && <p>새 메시지 받기 · {data.acceptsDirectMessages ? '켜짐' : '꺼짐'}</p>}
                </div>,
            });
            if (!approved || !current()) return false;
            const fresh = await readMemberProfile(scope, signal());
            if (!current()) return false;
            if (!sameProfile(profile, fresh)) {
                setNotice('다른 곳에서 프로필이 바뀌어 저장하지 않았어요. 최신 프로필을 확인하고 다시 요청해 주세요.');
                return false;
            }
            return true;
        },
        matches(saved, data, file) {
            return ownProfile(saved, memberId) && (!profile || saved.publicId === profile.publicId)
                && saved.nickname === data.nickname && (saved.bio ?? '') === data.bio && saved.visibility === data.visibility
                && (!file || Boolean(saved.avatarUrl)) && (!data.resetPhoto || !saved.avatarUrl)
                && (!data.activityVisibility || sameActivity(saved.activityVisibility, data.activityVisibility))
                && (data.acceptsDirectMessages == null || saved.acceptsDirectMessages === data.acceptsDirectMessages);
        },
        onError(error) {
            if (!current() || error?.name === 'AbortError') return;
            if (isResponseUnconfirmed(error)) {
                void client.invalidateQueries({ queryKey: feedKeys.profile() });
                setNotice('저장 결과를 확인하지 못했어요. 마이페이지에서 먼저 확인해 주세요.');
            } else setNotice(error.message || '프로필을 저장하지 못했어요.');
        },
    };
    return <>
        <PublicProfileEditor profile={profile} guard={guard} onNavigate={onNavigate}
            onSaved={saved => { setNotice(''); client.setQueryData(queryKey, saved); }} />
        {notice && <p role="alert">{notice}</p>}
        <Link className="reserve-text-link" to="/my-page?tab=profile" onClick={onNavigate}>마이페이지에서 확인</Link>
    </>;
}

AssistantMemberProfile.propTypes = { scope: PropTypes.object.isRequired };
