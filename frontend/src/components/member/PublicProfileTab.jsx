import { useEffect, useId, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import { Form } from 'antd';
import { useNavigate } from 'react-router-dom';
import { Button, DataState } from '../common';
import FormSelect from '../common/FormSelect';
import Switch from '../common/PreferenceSwitch';
import FeedProfileFields from '../feed/FeedProfileFields';
import { useFeedProfile } from '../../hooks/feedQueries';
import useSaveFeedProfile from '../../hooks/useSaveFeedProfile';
import { profileEditVersion } from '../../utils/assistantEditVersion';
import { profileChanged, profileFields } from '../../utils/feedProfileDraft';
import { authorPath } from '../../utils/feed';
import { resolveProfileAvatar } from '../../utils/image';
import { currentSession } from '../../api/sessionScope';
import useAuthStore from '../../store/useAuthStore';
import PublicProfileSkeleton from './PublicProfileSkeleton';
import { readFeedCommentForProfile } from '../../utils/feedCommentProfileNavigation';
import ProfilePhotoPicker from '../common/ProfilePhotoPicker';
import { profilePhotoPreviewUrl } from '../../utils/imageUploadPolicy';
import ProfilePhotoResetButton from '../common/ProfilePhotoResetButton';
import IconTool from '../common/IconTool';
import { ArrowLeftOutlined, SyncOutlined, UserOutlined } from '../common/icons';
import { isReadAccessDenied } from '../../hooks/liveUpdateQueries';
import useReducedMotion from '../../hooks/useReducedMotion';

const NICKNAME_SUGGESTIONS = [
    '땅을 파는 두더지', '고개를 내민 수달', '느긋한 거북이', '낮잠 자는 고양이',
    '산책 나온 펭귄', '메뉴 고르는 너구리', '나뭇잎 모으는 토끼', '햇살 보는 고슴도치',
    '콩을 줍는 다람쥐', '꽃을 보는 참새', '별을 세는 여우', '빵을 굽는 곰',
];

const activities = { posts: '게시물', comments: '댓글', stores: '가게', reviews: '리뷰' };
const activityAudienceOptions = [
    { value: 'INHERIT', label: '프로필 공개 범위 따르기' },
    { value: 'PUBLIC', label: '전체 공개' },
    { value: 'MEMBERS', label: '로그인한 회원만' },
    { value: 'PRIVATE', label: '나만 보기' },
];

const editorFields = profile => ({
    ...profileFields(profile),
    activityVisibility: profile?.activityVisibility
        ? Object.fromEntries(Object.keys(activities).map(key => [key, profile.activityVisibility[key] ?? 'INHERIT']))
        : undefined,
    acceptsDirectMessages: profile?.acceptsDirectMessages,
});

export function PublicProfileEditor({ profile, guard, onSaved, onNavigate }) {
    const [form] = Form.useForm();
    const formId = useId();
    const lock = useRef(false);
    const session = useRef(currentSession().epoch);
    // 백그라운드 조회가 편집 중인 값과 충돌 검사용 버전을 바꾸지 않도록 함께 보관해요.
    const [savedProfile, setSavedProfile] = useState(profile);
    const savedFields = editorFields(savedProfile);
    const accountImage = useAuthStore(state => state.user?.profileImageUrl || state.user?.profileImage);
    const reducedMotion = useReducedMotion();
    const [pendingPhoto, setPendingPhoto] = useState(null);
    useEffect(() => () => { if (pendingPhoto?.url) URL.revokeObjectURL(pendingPhoto.url); }, [pendingPhoto?.url]);
    const navigate = useNavigate();
    const commentDraft = !guard && readFeedCommentForProfile();
    const returnToComment = () => {
        const current = readFeedCommentForProfile();
        if (current) navigate(current.path, { replace: true });
    };
    const save = useSaveFeedProfile(data => {
        setSavedProfile(data);
        form.setFieldsValue(editorFields(data));
        setPendingPhoto(null);
        onSaved?.(data);
    }, guard);
    const visibleFields = values => {
        const { activityVisibility, acceptsDirectMessages, ...base } = values;
        return { ...base, ...(profile?.activityVisibility && { activityVisibility }),
            ...(typeof profile?.acceptsDirectMessages === 'boolean' && { acceptsDirectMessages }) };
    };
    const changed = values => Boolean(pendingPhoto) || profileChanged(savedFields, values);
    const submit = async values => {
        const fields = visibleFields(values);
        if (lock.current || save.isPending || !changed(fields)) return;
        lock.current = true;
        try { await save.mutateAsync({ ...fields,
            session: session.current, expectedVersion: profileEditVersion(savedProfile), avatarFile: pendingPhoto?.file,
            resetPhoto: pendingPhoto === 'reset' }); }
        catch { /* 공유 저장 처리에서 오류를 표시하고 입력값을 보존한다. */ }
        finally { lock.current = false; }
    };
    const suggestNickname = () => {
        if (lock.current || save.isPending) return;
        const current = form.getFieldValue('nickname')?.trim();
        const choices = NICKNAME_SUGGESTIONS.filter(name => name !== current);
        form.setFieldValue('nickname', choices[Math.floor(Math.random() * choices.length)]);
    };
    const savedImage = resolveProfileAvatar(profile, accountImage);
    const preview = pendingPhoto === 'reset' ? undefined : pendingPhoto?.url || savedImage;
    const publicPath = authorPath(profile?.publicId);
    const legacyVisibility = Boolean(profile?.publicId && !profile.visibility);
    return <Form form={form} name={guard ? formId : undefined} layout="vertical" size="large" requiredMark={false} disabled={save.isPending} onFinish={submit}
        initialValues={savedFields}>
        <FeedProfileFields legacyVisibility={legacyVisibility}
            nicknameTool={<IconTool label="랜덤 닉네임" icon={<SyncOutlined aria-hidden="true" />} onClick={suggestNickname} disabled={save.isPending} />}
            avatarField={<Form.Item className="reserve-account-public-profile-avatar"
            label={<><span>프로필 사진</span>{publicPath && <IconTool label="내 프로필 보기" icon={<UserOutlined aria-hidden="true" />}
                disabled={save.isPending} to={publicPath} onClick={onNavigate} />}</>} style={{ marginBottom: 16 }}>
            <div className="reserve-profile-picker">
                <ProfilePhotoPicker src={preview} disabled={save.isPending} animate={!reducedMotion && Boolean(pendingPhoto)}
                    onDiscard={() => setPendingPhoto(pendingPhoto ? null : 'reset')}
                    onSelect={file => {
                        const url = profilePhotoPreviewUrl(file);
                        if (url) setPendingPhoto({ file, url });
                    }} />
                {pendingPhoto
                    ? <ProfilePhotoResetButton disabled={save.isPending} onClick={() => setPendingPhoto(null)}>사진 변경 취소</ProfilePhotoResetButton>
                    : savedImage && <ProfilePhotoResetButton disabled={save.isPending} onClick={() => setPendingPhoto('reset')} />}
            </div>
        </Form.Item>} />
        {profile?.activityVisibility && <fieldset className="reserve-profile-audiences">
            <legend>프로필 활동별 공개 범위</legend>
            <p>프로필 전체 범위 안에서 각 목록을 볼 수 있는 대상을 정해요.</p>
            <div>
                {Object.entries(activities).map(([key, label]) => <Form.Item key={key} name={['activityVisibility', key]} label={label}>
                    <FormSelect aria-label={`${label} 공개 범위`} options={activityAudienceOptions} />
                </Form.Item>)}
            </div>
        </fieldset>}
        {typeof profile?.acceptsDirectMessages === 'boolean' && <Form.Item label="새 메시지 받기"
            name="acceptsDirectMessages" valuePropName="checked" extra="프로필을 볼 수 있는 로그인 회원이 대화를 시작할 수 있어요.">
            <Switch aria-label="새 메시지 받기" />
        </Form.Item>}
        <Form.Item noStyle shouldUpdate>
            {({ getFieldsValue }) => <Button htmlType="submit" loading={save.isPending}
                disabled={save.isPending || !changed(visibleFields(getFieldsValue(true)))} block>저장</Button>}
        </Form.Item>
        <div className="reserve-account-public-profile-actions">
            {commentDraft && <span style={{ marginRight: 'auto' }}><IconTool kind="navigation" label="댓글로 돌아가기" icon={<ArrowLeftOutlined aria-hidden="true" />}
                disabled={save.isPending} onClick={returnToComment} /></span>}
        </div>
    </Form>;
}
PublicProfileEditor.propTypes = {
    profile: PropTypes.object, guard: PropTypes.object, onSaved: PropTypes.func, onNavigate: PropTypes.func,
};

export default function PublicProfileTab() {
    const memberId = useAuthStore(state => state.user?.id);
    const sessionRevision = useAuthStore(state => state.sessionRevision);
    const profile = useFeedProfile(Boolean(memberId));
    if (profile.isError && (profile.data === undefined || isReadAccessDenied(profile.error))) {
        return <DataState compact state="error" title="프로필을 불러오지 못했어요." error={profile.error}
            onRetry={profile.refetch} retrying={profile.isFetching} />;
    }
    if (profile.isPending || profile.data === undefined) return <PublicProfileSkeleton />;
    return <>
        <PublicProfileEditor key={`${memberId}:${sessionRevision}`} profile={profile.data} />
        {profile.isError && <DataState compact state="error" role="status" aria-live="polite"
            title="최신 정보를 불러오지 못했어요." error={profile.error}
            onRetry={profile.refetch} retrying={profile.isFetching} />}
    </>;
}
