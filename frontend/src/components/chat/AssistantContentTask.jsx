import { lazy, Suspense, useLayoutEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Modal } from 'antd';
import PropTypes from 'prop-types';
import api from '../../api/axios';
import { isCurrentSession } from '../../api/sessionScope';
import { API_ENDPOINTS } from '../../constants/api';
import { feedKeys, invalidateFeed, useFeedConfig } from '../../hooks/feedQueries';
import { isReadAccessDenied } from '../../hooks/queryReadPolicy';
import useMessage from '../../hooks/useMessage';
import feedService from '../../services/feedService';
import useAuthStore from '../../store/useAuthStore';
import { currentTask } from '../../utils/assistantTasks';
import { feedDate, feedTotal, postPath } from '../../utils/feed';
import { canManageStoreNews } from '../../utils/storeNews';
import Bone from '../common/Bone';
import Button from '../common/Button';
import DataState from '../common/DataState';
import Pagination from '../common/Pagination';
import RefreshButton from '../common/RefreshButton';
import TextLink from '../common/TextLink';
import FeedItemMenu from '../feed/FeedItemMenu';
import AssistantPromotionDraft from './AssistantPromotionDraft';
import { ownProfile, readMemberProfile } from './assistantMemberActions';
import useMemberConfirmation from './useMemberConfirmation';

const FeedEditor = lazy(() => import('../feed/FeedEditor'));
const InquiryModal = lazy(() => import('../common/InquiryModal'));
const pageSize = 5;
const ownedPost = post => post?.mine === true && Number.isSafeInteger(post.id) && post.id > 0
    && Number.isSafeInteger(post.revision) && !post.news && !['DELETED', 'DRAFT'].includes(post.state);
const summary = text => {
    const chars = Array.from(text?.trim() || '사진 게시물');
    return chars.length > 64 ? `${chars.slice(0, 64).join('')}…` : chars.join('');
};

function currentMember(memberId, revision, state = useAuthStore.getState()) {
    return state.isLoggedIn && !state.authRestoring && !state.isLoggingOut && state.user?.role === 'ADMIN'
        && state.user.id === memberId && state.user.termsAgreed !== false
        && state.sessionRevision === revision && isCurrentSession(revision);
}

function MyPosts({ scope, onNavigate }) {
    const { memberId, revision, current, enabled, onEditing } = scope;
    const client = useQueryClient();
    const [confirmModal, holder] = Modal.useModal();
    const { confirm, message } = useMessage({ confirmModal });
    const { ask, signal } = useMemberConfirmation(scope);
    const [editor, setEditor] = useState(() => scope.task.operation === 'create' ? { post: null } : undefined);
    const [page, setPage] = useState(1);
    const [result, setResult] = useState('');
    const dialog = useRef(null);
    const config = useFeedConfig(enabled);
    const params = { page: page - 1, size: pageSize, drafts: false };
    const startOpen = editor?.post === null && scope.task.operation === 'create' && config.data?.enabled === true;
    useLayoutEffect(() => { if (startOpen) onEditing?.(true); }, [startOpen, onEditing]);
    const posts = useQuery({
        queryKey: [...feedKeys.mine(params), memberId, revision],
        queryFn: async ({ signal }) => {
            const result = await feedService.myPosts(params, signal);
            const rows = result.content.filter(ownedPost).map(({ id, publicId, state, revision, content, createdAt }) =>
                ({ id, publicId, state, revision, content: summary(content), createdAt }));
            return { rows, total: feedTotal(result) };
        },
        enabled: enabled && config.data?.enabled === true && !config.isError, retry: false, gcTime: 0,
    });
    const remove = post => {
        if (dialog.current || !current()) return;
        let confirmed = false;
        dialog.current = confirm({
            title: '게시물을 삭제할까요?', okText: '삭제', okButtonProps: { danger: true },
            rootClassName: 'sentry-block', focusable: { autoFocusButton: 'cancel' }, destroyOnHidden: true,
            content: <><p>{post.content}</p>삭제한 글과 첨부 사진은 복원할 수 없어요.</>,
            onOk: async () => {
                if (confirmed || !dialog.current || !current()) return;
                confirmed = true;
                try {
                    const latest = await feedService.detail(post.id);
                    if (!dialog.current || !current()) return;
                    if (!ownedPost(latest) || latest.id !== post.id || latest.state !== post.state
                        || latest.publicId !== post.publicId || latest.revision !== post.revision) {
                        message.warning('게시물이 변경됐어요. 다시 확인해주세요.');
                        await posts.refetch();
                        return;
                    }
                    const deleted = await feedService.removeReviewedPost(post.id, post.revision);
                    if (!current()) return;
                    if (deleted == null) {
                        setResult('게시물을 삭제했어요.');
                        message.success('게시물을 삭제했어요.');
                        if (page > 1 && posts.data.rows.length === 1) setPage(page - 1);
                    } else message.warning('삭제 결과를 확인하지 못했어요. 내 게시물에서 확인해 주세요.');
                    await invalidateFeed(client);
                } catch {
                    if (current()) message.error('게시물 삭제를 확인하지 못했어요. 목록을 다시 확인해주세요.');
                }
            },
            afterClose: () => { dialog.current = null; },
        });
    };
    const denied = isReadAccessDenied(config.error) || isReadAccessDenied(posts.error);
    if (!enabled && (!editor || denied || !config.data?.enabled)) return null;
    if ((config.isError || posts.isError) && (!editor || denied || !config.data)) {
        const failed = config.isError ? config : posts;
        return <DataState compact state="error" title="게시물을 불러오지 못했어요." error={failed.error}
            onRetry={failed.refetch} retrying={failed.isFetching} />;
    }
    if (config.isPending) return <Bone pageLoading={false} />;
    if (config.data?.enabled !== true) return <p>피드를 준비하고 있어요.</p>;
    const compose = post => {
        if (!current()) return;
        setResult('');
        setEditor({ post });
        onEditing?.(true);
    };
    const close = () => { setEditor(null); onEditing?.(false); };
    const guard = {
        current,
        profile: {
            current,
            async approve(data) {
                const audience = { PUBLIC: '전체 공개', MEMBERS: '로그인한 회원만', PRIVATE: '나만 보기' };
                if (!await ask({ title: '게시물에 사용할 프로필을 만들까요?', okText: '프로필 만들기',
                    content: <div className="sentry-block"><p>{data.nickname} · {audience[data.visibility]}</p>
                        <p>{data.bio || '소개 없음'}</p></div> }) || !current()) return false;
                if (await readMemberProfile(scope, signal()) === null) return true;
                message.warning('이미 프로필이 있어요. 최신 프로필로 다시 열어 주세요.');
                return false;
            },
            matches: (saved, data) => ownProfile(saved, memberId) && saved.nickname === data.nickname
                && saved.visibility === data.visibility && (saved.bio ?? '') === data.bio,
            onError: error => {
                if (current() && error?.name !== 'AbortError') message.error('프로필 저장 결과를 확인해 주세요.');
            },
        },
        async approve({ fields, draft, profile, images, post }) {
            if (!current()) return false;
            if (post && (!ownedPost(post) || post.id !== editor?.post?.id || post.publicId !== editor.post.publicId)) {
                message.warning('선택한 게시물을 다시 확인해 주세요.');
                return false;
            }
            if (draft) return true;
            const approved = await ask({
                title: post ? '게시물을 수정할까요?' : '피드에 게시할까요?', okText: post ? '수정 저장' : '게시하기',
                content: <div className="sentry-block">
                    <p>{profile.nickname} · 사진 {images.length}장{fields.region && ' · ' + fields.region}</p>
                    <p>{fields.content?.trim() || '사진 게시물'}</p>
                </div>,
            });
            if (!approved || !current()) return false;
            const [owner, latest] = await Promise.all([
                readMemberProfile(scope, signal()).catch(() => null),
                post ? feedService.detail(post.id, signal()).catch(() => null) : null,
            ]);
            if (!current()) return false;
            if (!owner || owner.publicId !== profile.publicId || owner.nickname !== profile.nickname || owner.visibility !== profile.visibility
                || owner.avatarUrl !== profile.avatarUrl || post && (!ownedPost(latest) || latest.id !== post.id
                    || latest.publicId !== post.publicId || latest.revision !== post.revision || latest.state !== post.state)) {
                message.warning('게시물이나 작성자 정보를 다시 확인해 주세요.');
                return false;
            }
            return true;
        },
    };
    const saved = (post, draft) => {
        if (current()) {
            setResult(draft ? '임시저장했어요.' : editor?.post ? '게시물을 수정했어요.' : '피드에 게시했어요.');
            if (!draft) setPage(1);
        }
        close();
    };
    return <>
        {enabled && !posts.isError && !config.isError && <>
            {holder}
            <div className="reserve-messenger-ai-preference-actions">
                <Button size="sm" onClick={() => compose(null)}>글쓰기</Button>
                <TextLink to="/feed?view=mine" onClick={onNavigate}>내 게시물 전체 보기</TextLink>
            </div>
            {result && <p role="status">{result}</p>}
            {posts.isPending ? <Bone pageLoading={false} /> : !posts.data.rows.length ? <p>이 페이지에 게시물이 없어요.</p>
                : <ul className="reserve-messenger-ai-reservations">{posts.data.rows.map(post => {
                    const path = postPath(post.publicId);
                    return <li key={post.id}>
                        <div className="reserve-messenger-ai-preference-actions">
                            {path ? <TextLink to={path} onClick={onNavigate}>{post.content}</TextLink> : post.content}
                            <FeedItemMenu label="게시물 메뉴" actions={[
                                scope.task.operation !== 'delete' && post.state === 'PUBLISHED' && { key: 'edit', icon: 'edit', label: '게시물 수정',
                                    onClick: () => compose(post) },
                                scope.task.operation !== 'edit' && { key: 'delete', icon: 'delete', label: '게시물 삭제', danger: true, onClick: () => remove(post) },
                            ]} />
                        </div>
                        <span>{feedDate(post.createdAt)}</span>
                    </li>;
                })}</ul>}
            {posts.data && <Pagination current={page} total={posts.data.total} pageSize={pageSize} showSizeChanger={false}
                hideOnSinglePage size="small" onChange={setPage} />}
        </>}
        {editor !== undefined && <Suspense fallback={<Bone pageLoading={false} />}>
            <FeedEditor open={Boolean(editor)} post={editor?.post} config={config.data} onClose={close} onSaved={saved} guard={guard} />
        </Suspense>}
    </>;
}
MyPosts.propTypes = { scope: PropTypes.object.isRequired, onNavigate: PropTypes.func };

function MyInquiries({ scope: { task, memberId, revision, current, enabled, onEditing } }) {
    const [page, setPage] = useState(1);
    const [open, setOpen] = useState(() => task.operation === 'create' ? true : undefined);
    const [received, setReceived] = useState(null);
    useLayoutEffect(() => { if (open && task.operation === 'create') onEditing?.(true); }, [open, task.operation, onEditing]);
    const inquiries = useQuery({
        queryKey: ['inquiries', 'mine', memberId, revision, page],
        queryFn: async ({ signal }) => {
            const result = await api.get(API_ENDPOINTS.INQUIRY.MY, { params: { page: page - 1, size: pageSize }, signal });
            // 원문과 연락처는 대화 기록이나 조회 캐시에 남기지 않아요.
            const rows = result.content.filter(item => item.memberId === memberId && Number.isSafeInteger(item.id))
                .map(({ id, title, statusDisplayName, answer, createdAt }) => ({ id, title, statusDisplayName, answer, createdAt }));
            return { rows, total: feedTotal(result) };
        },
        enabled: enabled && !(open && task.operation === 'create'), retry: false, gcTime: 0,
    });
    const reload = () => { if (current()) void inquiries.refetch(); };
    const compose = () => {
        if (!current()) return;
        setReceived(null);
        setOpen(true);
        onEditing?.(true);
    };
    const close = () => {
        setOpen(false);
        onEditing?.(false);
        if (!current()) return;
        if (page !== 1) setPage(1);
        else if (task.operation !== 'create') reload();
    };
    const guard = {
        current,
        onReceived(result, request) {
            if (!current() || result?.memberId !== memberId || !Number.isSafeInteger(result.id) || result.id < 1
                || result.category !== request.category || result.title !== request.title || !result.statusDisplayName) return false;
            setReceived({ id: result.id, status: result.statusDisplayName });
            return true;
        },
    };
    return <>
        {enabled && <>
            <div className="reserve-messenger-ai-preference-actions">
                <Button size="sm" onClick={compose}>문의하기</Button>
                <RefreshButton label="내 문의 새로고침" loading={inquiries.isFetching} onReload={reload} />
            </div>
            {received && !inquiries.isError && <p role="status">문의 {received.id}번 접수 · {received.status}</p>}
            {inquiries.isError ? <DataState compact state="error" title="내 문의를 불러오지 못했어요." error={inquiries.error}
                onRetry={reload} retrying={inquiries.isFetching} />
                : inquiries.isPending ? <Bone pageLoading={false} /> : <>
                    {!inquiries.data.rows.length ? <p>접수한 문의가 없어요.</p>
                        : <ul className="reserve-messenger-ai-reservations">{inquiries.data.rows.map(row => <li key={row.id}>
                            <strong>{row.title}</strong>
                            <span>{[row.statusDisplayName, feedDate(row.createdAt)].filter(Boolean).join(' · ')}</span>
                            {row.answer && <div className="reserve-messenger-ai-context"><p>{row.answer}</p></div>}
                        </li>)}</ul>}
                    <Pagination current={page} total={inquiries.data.total} pageSize={pageSize} showSizeChanger={false}
                        hideOnSinglePage size="small" onChange={setPage} />
                </>}
        </>}
        {open !== undefined && <Suspense fallback={<Bone pageLoading={false} />}>
            <InquiryModal open={open} onClose={close} guard={guard} />
        </Suspense>}
    </>;
}
MyInquiries.propTypes = { scope: PropTypes.object.isRequired };

function Content({ task, kind, memberId, revision, onNavigate, onEditing }) {
    const active = useRef(true);
    useLayoutEffect(() => {
        active.current = true;
        return () => { active.current = false; };
    }, []);
    const scope = { task, kind, storePublicId: task.storePublicId, memberId, revision, enabled: currentTask(task), onEditing,
        current: () => active.current && currentTask(task) && currentMember(memberId, revision) };
    return <div className="reserve-messenger-ai-booking sentry-block">
        {kind === 'feed' && <MyPosts scope={scope} onNavigate={onNavigate} />}
        {kind === 'support' && <MyInquiries scope={scope} />}
        {kind === 'promotion' && <AssistantPromotionDraft scope={scope} initialType={task.newsType} onNavigate={onNavigate} />}
    </div>;
}

export default function AssistantContentTask({ task, kind, memberId, revision, onNavigate, editing, onEditing }) {
    const ready = useAuthStore(state => currentMember(memberId, revision, state)
        && (kind !== 'promotion' || canManageStoreNews(state.user)));
    // 만료 후에는 이미 연 독립 작성 화면만 유지하고, 목록 조회와 새 작업은 중단해요.
    const continuing = editing && (kind === 'feed' || kind === 'support');
    if (!ready || task?.kind !== kind || (!currentTask(task) && !continuing)) return null;
    return <Content key={`${memberId}:${revision}:${kind}:${task.expiresAt}`} task={task}
        kind={kind} memberId={memberId} revision={revision} onNavigate={onNavigate} onEditing={onEditing} />;
}
AssistantContentTask.propTypes = Content.propTypes = {
    task: PropTypes.object.isRequired,
    kind: PropTypes.oneOf(['feed', 'support', 'promotion']).isRequired,
    memberId: PropTypes.oneOfType([PropTypes.string, PropTypes.number]).isRequired,
    revision: PropTypes.number.isRequired, onNavigate: PropTypes.func, editing: PropTypes.bool, onEditing: PropTypes.func,
};
