import { lazy, Suspense, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocation, useNavigate } from 'react-router-dom';
import { Bone, Button, DataState } from '../common';
import IconTool from '../common/IconTool';
import CollapsibleContent from '../common/CollapsibleContent';
import AnimatedContent from '../common/AnimatedContent';
import RetryButton from '../common/RetryButton';
import { CloseOutlined } from '../common/icons';
import FeedCommentRow, { FeedCommentContent } from './FeedCommentRow';
import { useCommentPages, useReplyPosition, useReplyVisit } from './feedReplyRestore';
import ChatComposer from '../chat/ChatComposer';
import CommentAttachments from './CommentAttachments';
import { interactionKeys, invalidateInteractions, useFeedInteractions } from '../../hooks/feedInteractionQueries';
import { useFeedProfile } from '../../hooks/feedQueries';
import service from '../../services/feedInteractionService';
import feedService from '../../services/feedService';
import useAuthStore from '../../store/useAuthStore';
import useMessage from '../../hooks/useMessage';
import { photosChanged } from '../../hooks/useComposerChanges';
import { feedTotal } from '../../utils/feed';
import { prepareFeedPhoto, reorderFeedPhotos } from '../../utils/feedPhoto';
import useExitAnimation from '../../hooks/useExitAnimation';
import useReducedMotion from '../../hooks/useReducedMotion';
import { assertCurrentSession, currentSession, isCurrentSession } from '../../api/sessionScope';
import { saveRedirect } from '../../utils/redirect';
import { normalizePublicId } from '../../utils/publicAddress';
import { forgetFeedCommentForProfile, readFeedCommentForProfile, rememberFeedCommentForProfile } from '../../utils/feedCommentProfileNavigation';
import useListRefreshAnchor from '../../hooks/useListRefreshAnchor';
import { httpStatusOf, isMissingRequestError } from '../../utils/listErrorMessage';
import { isBlockingListReadError } from '../../hooks/liveUpdateQueries';

const FeedReportModal = lazy(() => import('./FeedReportModal'));
const nextPage = (last, pages) => pages.reduce((count, page) => count + (page.content?.length || 0), 0) < feedTotal(last) ? pages.length : undefined;
const requestPage = { size: 20 };

function CommentReplies({ parent, focusedReply, submittedReplyId, visit, onReply, onEdit, onDelete, onReport }) {
    const replyToComment = parent.state === 'PUBLISHED' ? onReply : undefined;
    const { restored, track } = visit;
    const restoredPages = restored?.branches.get(parent.id);
    const [expanded, setExpanded] = useState(restored ? Boolean(restoredPages && (parent.replyCount || focusedReply || submittedReplyId))
        : Boolean(focusedReply || submittedReplyId));
    const [initialOpen, setInitialOpen] = useState(Boolean(restoredPages));
    const [previousFocusedId, setPreviousFocusedId] = useState(focusedReply?.id);
    if (previousFocusedId !== focusedReply?.id) {
        setPreviousFocusedId(focusedReply?.id);
        if (focusedReply?.id && !restored) setExpanded(true);
    }
    const [previousSubmittedId, setPreviousSubmittedId] = useState(submittedReplyId);
    if (previousSubmittedId !== submittedReplyId) {
        setPreviousSubmittedId(submittedReplyId);
        if (submittedReplyId) setExpanded(true);
    }
    const listRef = useRef(null);
    const reduced = useReducedMotion();
    const { shouldRender, isClosing } = useExitAnimation(expanded, reduced ? 0 : 200);
    const replies = useInfiniteQuery({ queryKey: interactionKeys.replies(parent.id), initialPageParam: 0,
        queryFn: ({ pageParam, signal }) => service.replies(parent.id, { ...requestPage, page: pageParam }, signal), enabled: expanded, getNextPageParam: nextPage });
    const unavailable = [401, 403].includes(httpStatusOf(replies.error)) || isMissingRequestError(replies.error);
    const { items, shown, busy, hasMore, more } = useCommentPages(replies, expanded && !unavailable, restoredPages);
    const visibleReplies = focusedReply && !replies.isPending && !unavailable && !items.some(item => item.id === focusedReply.id)
        ? [...items, focusedReply] : items;
    const submittedInList = items.some(item => item.id === submittedReplyId);
    const submitted = useQuery({
        queryKey: interactionKeys.comment(submittedReplyId),
        queryFn: ({ signal }) => service.comment(submittedReplyId, signal),
        // 오래된 답글부터 불러오므로 방금 등록한 답글이 현재 페이지 밖에 있을 수 있다.
        enabled: expanded && Boolean(submittedReplyId) && !unavailable && !replies.isPending && !replies.isFetching
            && !submittedInList && submittedReplyId !== focusedReply?.id,
        retry: false,
    });
    const additionalReply = submitted.isSuccess && submitted.data?.state === 'PUBLISHED'
        && submitted.data.id === submittedReplyId && submitted.data.parentId === parent.id
        && submitted.data.postId === parent.postId && !submittedInList && submittedReplyId !== focusedReply?.id ? submitted.data : null;
    const submittedVisible = Boolean(submittedReplyId && !unavailable && (submittedInList || additionalReply || focusedReply?.id === submittedReplyId));
    const count = parent.replyCount || (submittedVisible ? 1 : 0);
    useLayoutEffect(() => {
        if (expanded && !unavailable && (count || focusedReply)) return track(parent.id, shown || 1);
    }, [expanded, unavailable, count, focusedReply, track, parent.id, shown]);
    useListRefreshAnchor(listRef, `replies:${parent.id}`, replies.isFetching && !replies.isFetchingNextPage, unavailable ? null : replies.data);
    if (!count && !focusedReply && !(submittedReplyId && expanded && (replies.isPending || replies.isFetching || submitted.isFetching))) return null;
    return <div className="reserve-feed-replies">
        <Button variant="ghost-sm" onClick={() => { setInitialOpen(false); setExpanded(value => !value); }} aria-expanded={expanded}>
            {expanded ? '답글 접기' : `답글 ${count}개 보기`}</Button>
        {shouldRender && <div className={`reserve-feed-replies-body${isClosing ? ' is-closing' : focusedReply || initialOpen ? ' is-anchor-open' : ''}`} inert={isClosing ? true : undefined} aria-hidden={isClosing || undefined}><div ref={listRef} className="reserve-feed-replies-inner" aria-busy={busy || submitted.isFetching}>
            <AnimatedContent motionKey={String(submittedReplyId ?? '')} ready={submittedVisible && !isClosing}
                motionTarget={submittedReplyId ? `[data-list-item-id="comment:${submittedReplyId}"] .reserve-feed-comment-content` : undefined}>
                {replies.isError && replies.data && !unavailable && <DataState compact state="error" title="답글을 갱신하지 못했어요." error={replies.error} onRetry={replies.refetch} retrying={replies.isFetching} />}
                {replies.isPending && !replies.data ? <Bone width="85%" height={42} /> : replies.isError && (!replies.data || unavailable) && <DataState compact state="error" title="답글을 불러오지 못했어요." error={replies.error} onRetry={replies.refetch} retrying={replies.isFetching} />}
                {!unavailable && visibleReplies.map(item => <CommentItem key={item.id} visit={visit} item={item.id === focusedReply?.id ? focusedReply : item}
                    onReply={replyToComment} onEdit={onEdit} onDelete={onDelete} onReport={onReport} />)}
                {!unavailable && additionalReply && <CommentItem item={additionalReply} visit={visit} onReply={replyToComment} onEdit={onEdit} onDelete={onDelete} onReport={onReport} />}
                {!unavailable && hasMore && <Button size="sm" variant="ghost-sm" loading={replies.isFetchingNextPage} onClick={more}>답글 더 보기</Button>}
            </AnimatedContent>
        </div></div>}
    </div>;
}
CommentReplies.propTypes = { parent: PropTypes.object.isRequired, focusedReply: PropTypes.object, submittedReplyId: PropTypes.number, visit: PropTypes.object.isRequired, onReply: PropTypes.func, onEdit: PropTypes.func, onDelete: PropTypes.func, onReport: PropTypes.func };

function CommentItem({ item, focusedReply, submittedReply, visit, onReply, onEdit, onDelete, onReport }) {
    const actions = { edit: onEdit, delete: onDelete, report: onReport };
    return <FeedCommentRow item={item} onAction={action => actions[action](item)} onMention={event => visit.onMention(event, item.id)}
        replies={!item.parentId && <CommentReplies parent={item} focusedReply={focusedReply} visit={visit}
            submittedReplyId={submittedReply?.parentId === item.id ? submittedReply.id : undefined}
            onReply={onReply} onEdit={onEdit} onDelete={onDelete} onReport={onReport} />}>
        <FeedCommentContent item={item} onReply={onReply ? () => onReply(item) : undefined} />
    </FeedCommentRow>;
}
CommentItem.propTypes = { item: PropTypes.object.isRequired, focusedReply: PropTypes.object, submittedReply: PropTypes.object, visit: PropTypes.object.isRequired, onReply: PropTypes.func, onEdit: PropTypes.func, onDelete: PropTypes.func, onReport: PropTypes.func };

function CommentComposerTarget({ target, onCancel, busy }) {
    const [lastTarget, setLastTarget] = useState(target);
    if (target && target !== lastTarget) setLastTarget(target);
    const shown = target ?? lastTarget;
    const nickname = shown?.parent?.author?.nickname;
    return <CollapsibleContent open={Boolean(target)} bodyClassName="reserve-feed-comment-target" retainHeight animateOnMount={false}>
        {shown?.edit ? <span>댓글 수정</span> : nickname &&
            <span><span className="reserve-feed-reply-mention">@{nickname}</span>님에게 답글</span>}
        <IconTool label={shown?.edit ? '댓글 수정 취소' : '답글 작성 취소'} icon={<CloseOutlined aria-hidden="true" />}
            onClick={onCancel} disabled={busy || !target} />
    </CollapsibleContent>;
}
CommentComposerTarget.propTypes = { target: PropTypes.object, onCancel: PropTypes.func.isRequired, busy: PropTypes.bool };

export default function FeedComments({ postId, postPublicId }) {
    const memberId = useAuthStore(state => state.user?.id);
    const role = useAuthStore(state => state.user?.role);
    const revision = useAuthStore(state => state.sessionRevision);
    return <FeedCommentsSession key={`${postId}:${memberId}:${role}:${revision}`} postId={postId} postPublicId={postPublicId} />;
}

function FeedCommentsSession({ postId, postPublicId }) {
    const user = useAuthStore(state => state.user);
    const sessionRevision = useAuthStore(state => state.sessionRevision);
    const [returningDraft] = useState(() => readFeedCommentForProfile(postId));
    const { restored, track, remember, readPosition } = useReplyVisit(postId, user, sessionRevision);
    const config = useFeedInteractions();
    const enabled = config.data?.enabled === true;
    const profile = useFeedProfile(enabled && Boolean(user));
    const client = useQueryClient();
    const { message, confirm } = useMessage();
    const navigate = useNavigate();
    const location = useLocation();
    const reducedMotion = useReducedMotion();
    const [content, setContent] = useState(returningDraft?.content || '');
    const [images, setImages] = useState([]);
    const [preparing, setPreparing] = useState(false);
    const [target, setTarget] = useState(returningDraft?.target || null);
    const [submittedReply, setSubmittedReply] = useState(restored?.submitted ?? null);
    const [error, setError] = useState('');
    const [photoError, setPhotoError] = useState('');
    const [reportId, setReportId] = useState(null);
    const [reportMounted, setReportMounted] = useState(false);
    const nonce = useRef(returningDraft?.nonce || null);
    const input = useRef(null);
    const listRef = useRef(null);
    const lock = useRef(false);
    const confirmOpen = useRef(false);
    const generation = useRef(0);
    const objectUrls = useRef(new Set());
    const scrolledAnchor = useRef(null);
    const maxImages = config.data?.maxImages || 6;
    const maxBytes = config.data?.maxImageBytes || 7 * 1024 * 1024;
    const photosEnabled = config.data?.commentPhotosEnabled === true;
    const revokePhotos = () => { objectUrls.current.forEach(url => URL.revokeObjectURL(url)); objectUrls.current.clear(); };
    useEffect(() => () => { generation.current += 1; objectUrls.current.forEach(url => URL.revokeObjectURL(url)); objectUrls.current.clear(); }, []);
    useEffect(() => {
        if (!returningDraft || !isCurrentSession(returningDraft.session)) return;
        // 세션 키가 지역 상태를 초기화하므로 DOM을 붙인 뒤 사진 미리보기를 복원한다.
        const frame = requestAnimationFrame(() => {
            if (!isCurrentSession(returningDraft.session)) return;
            setImages(returningDraft.images.map(image => {
                if (!image.file) return image;
                const url = URL.createObjectURL(image.file); objectUrls.current.add(url); return { ...image, url };
            }));
            forgetFeedCommentForProfile(returningDraft.key);
            input.current?.focus({ preventScroll: true });
            document.getElementById('feed-comment-composer')?.scrollIntoView({ block: 'nearest' });
        });
        return () => cancelAnimationFrame(frame);
    }, [returningDraft]);
    const focusedId = location.hash.startsWith('#comment-') ? normalizePublicId(location.hash.slice(9)) : null;
    const focused = useQuery({ queryKey: interactionKeys.comment(focusedId), queryFn: ({ signal }) => service.comment(focusedId, signal),
        enabled: enabled && Boolean(focusedId), retry: false });
    const focusedUnavailable = [401, 403].includes(httpStatusOf(focused.error)) || isMissingRequestError(focused.error);
    const focusedComment = !focusedUnavailable && focused.data?.postId === postId
        && normalizePublicId(focused.data?.publicId) === focusedId ? focused.data : null;
    const focusedParent = useQuery({ queryKey: interactionKeys.comment(focusedComment?.parentId),
        queryFn: ({ signal }) => service.comment(focusedComment.parentId, signal), enabled: enabled && Boolean(focusedComment?.parentId), retry: false });
    const focusedParentUnavailable = [401, 403].includes(httpStatusOf(focusedParent.error)) || isMissingRequestError(focusedParent.error);
    const focusedRoot = focusedComment?.parentId ? (focusedParentUnavailable ? null : focusedParent.data) : focusedComment;
    const comments = useInfiniteQuery({ queryKey: interactionKeys.comments(postId), initialPageParam: 0,
        queryFn: ({ pageParam, signal }) => service.comments(postId, { ...requestPage, page: pageParam }, signal), enabled, getNextPageParam: nextPage });
    const commentsReady = enabled && !comments.isPending;
    useEffect(() => {
        const key = `${postId}:comments:${location.key}`;
        if (location.hash !== '#comments' || !commentsReady || returningDraft || restored || scrolledAnchor.current === key) return undefined;
        const frame = requestAnimationFrame(() => {
            if (!listRef.current) return;
            scrolledAnchor.current = key;
            listRef.current.scrollIntoView({ block: 'start', behavior: reducedMotion ? 'auto' : 'smooth' });
        });
        return () => cancelAnimationFrame(frame);
    }, [postId, location.key, location.hash, commentsReady, reducedMotion, returningDraft, restored]);
    const unavailable = [config, comments].some(query => [401, 403].includes(httpStatusOf(query.error))) || isMissingRequestError(comments.error);
    const activeRoot = !unavailable && focusedRoot?.postId === postId ? focusedRoot : null;
    useEffect(() => {
        const container = listRef.current;
        const key = `${postId}:${focusedId}:${location.key}`;
        if (!container || !focusedComment || !activeRoot || !commentsReady || restored || scrolledAnchor.current === key) return;
        let frame;
        const schedule = () => {
            cancelAnimationFrame(frame);
            frame = requestAnimationFrame(() => {
                const node = container.querySelector('#comment-' + focusedId);
                if (!node || scrolledAnchor.current === key) return;
                scrolledAnchor.current = key;
                observer.disconnect();
                node.focus({ preventScroll: true });
                node.scrollIntoView({ block: 'center', behavior: reducedMotion ? 'instant' : 'smooth' });
            });
        };
        const observer = new MutationObserver(schedule);
        observer.observe(container, { subtree: true, childList: true });
        schedule();
        return () => { observer.disconnect(); cancelAnimationFrame(frame); };
    }, [focusedComment, activeRoot, focusedId, postId, location.key, reducedMotion, commentsReady, restored]);
    const failure = config.isError && [401, 403].includes(httpStatusOf(config.error)) ? config : comments;
    const profileUnavailable = [401, 403].includes(httpStatusOf(profile.error));
    const { items, shown, busy, hasMore, more } = useCommentPages(comments, enabled && !unavailable, restored?.rootPages);
    const visit = { restored, track, onMention: (event, id) => remember(event, id, shown || 1, submittedReply) };
    useReplyPosition(listRef, readPosition, enabled && !unavailable && !returningDraft);
    const visibleRoots = activeRoot && !items.some(item => item.id === activeRoot.id) ? [...items, activeRoot] : items;
    const blockingError = isBlockingListReadError(comments.error, items);
    const backgroundFailure = !blockingError && [comments, config].find(query => query.isError && query.data !== undefined);
    const retryReads = () => Promise.allSettled([...(config.isError ? [config.refetch()] : []), ...(comments.isError ? [comments.refetch()] : [])]);
    const retrying = config.isFetching || comments.isFetching;
    useListRefreshAnchor(listRef, `comments:${postId}:${sessionRevision}`, comments.isFetching && !comments.isFetchingNextPage, unavailable ? null : comments.data);
    const save = useMutation({ mutationFn: async variables => {
        assertCurrentSession(variables.session);
        const mediaIds = [];
        for (const image of variables.images) {
            if (!image.id) {
                const uploaded = await feedService.upload(image.file);
                assertCurrentSession(variables.session);
                if (generation.current !== variables.generation) throw new Error('작성 화면이 바뀌었어요. 댓글을 다시 작성해주세요.');
                image.id = uploaded.id; // 뒤 요청이 실패해도 완료한 업로드는 재사용한다.
                setImages(current => current.map(item => item.uid === image.uid ? { ...item, id: uploaded.id } : item));
            }
            mediaIds.push(image.id);
        }
        variables.mediaIds = mediaIds;
        const saved = variables.edit ? await service.editComment(variables.edit.id, { content: variables.content, mediaIds, revision: variables.edit.revision })
            : await service.createComment(variables.postId, { content: variables.content, mediaIds, parentId: variables.parentId,
                ...(variables.replyToId ? { replyToId: variables.replyToId } : null), clientRequestId: variables.nonce });
        assertCurrentSession(variables.session); return saved;
    }, onSuccess: async (saved, variables) => {
        if (!isCurrentSession(variables.session) || generation.current !== variables.generation) return;
        if (saved.content !== variables.content || saved.state !== 'PUBLISHED' || (saved.images || []).map(image => image.id).join(',') !== variables.mediaIds.join(',')) {
            if (saved.state === 'PUBLISHED') setTarget({ edit: saved });
            nonce.current = null; message.warning('이전 댓글 저장은 완료됐어요. 작성 중인 내용은 남겨뒀어요. 다시 확인하고 저장해주세요.');
        } else {
            if (variables.parentId && saved.parentId === variables.parentId && saved.postId === postId && Number.isSafeInteger(saved.id)) {
                setSubmittedReply({ id: saved.id, parentId: saved.parentId });
            }
            revokePhotos(); setContent(''); setImages([]); setTarget(null); nonce.current = null; setError(''); setPhotoError(''); generation.current += 1;
        }
        await invalidateInteractions(client);
    }, onError: (failure, variables) => { if (!failure.isStaleSession && isCurrentSession(variables.session) && generation.current === variables.generation) message.error(failure.message || '댓글을 저장하지 못했어요.'); }, onSettled: () => { lock.current = false; } });
    const remove = useMutation({ mutationFn: async ({ id, session }) => {
        assertCurrentSession(session); await service.deleteComment(id); assertCurrentSession(session);
    },
        onSuccess: (_, variables) => {
            if (!isCurrentSession(variables.session)) return;
            setSubmittedReply(current => current?.id === variables.id ? null : current);
            void invalidateInteractions(client); message.success('댓글을 삭제했어요.');
        },
        onError: failure => { if (!failure.isStaleSession) message.error(failure.message); } });
    const login = () => {
        const path = `${location.pathname}${location.search}#comments`; saveRedirect(path);
        navigate('/login', { state: { from: { pathname: location.pathname, search: location.search, hash: '#comments' } } });
    };
    const focusComposer = () => requestAnimationFrame(() => {
        input.current?.focus({ preventScroll: true });
        document.getElementById('feed-comment-composer')?.scrollIntoView({ block: 'nearest', behavior: reducedMotion ? 'instant' : 'smooth' });
    });
    const choose = next => {
        if (save.isPending || lock.current || preparing) return;
        if (!user) { login(); return; }
        const apply = () => { generation.current += 1; revokePhotos(); setTarget(next); setContent(next?.edit?.content || '');
            setImages((next?.edit?.images || []).map(image => ({ ...image, uid: `saved-${image.id}` }))); nonce.current = null; setError(''); setPhotoError(''); focusComposer(); };
        if (confirmOpen.current) return;
        if (content.trim() !== (target?.edit?.content ?? '').trim() || photosChanged(target?.edit?.images, images)) {
            confirmOpen.current = true;
            confirm({ title: '작성 대상을 바꿀까요?', content: '아직 저장하지 않은 댓글 내용은 사라져요.',
                onOk: () => { confirmOpen.current = false; apply(); }, onCancel: () => { confirmOpen.current = false; } });
        } else apply();
    };
    const selectPhotos = async files => {
        if (preparing || lock.current || !photosEnabled) return;
        if (!user) { login(); return; }
        if (images.length + files.length > maxImages) { setPhotoError(`사진은 ${maxImages}장까지 등록할 수 있어요.`); return; }
        const stamp = generation.current; const session = currentSession().epoch; const additions = [];
        setPreparing(true); setError(''); setPhotoError('');
        try {
            for (const original of files) {
                if (!['image/jpeg', 'image/png', 'image/webp'].includes(original.type) || !original.size || original.size > maxBytes) throw new Error('JPG·PNG·WebP 사진을 한 장당 7MB 이하로 선택해주세요.');
                const file = await prepareFeedPhoto(original, maxBytes);
                assertCurrentSession(session);
                if (generation.current !== stamp) return;
                const url = URL.createObjectURL(file); objectUrls.current.add(url);
                additions.push({ uid: crypto.randomUUID(), file, url });
            }
            setImages(current => [...current, ...additions]);
        } catch (failure) {
            additions.forEach(image => { URL.revokeObjectURL(image.url); objectUrls.current.delete(image.url); });
            if (!failure.isStaleSession && generation.current === stamp) setPhotoError(failure.message);
        } finally { setPreparing(false); }
    };
    const submit = event => {
        event?.preventDefault();
        if (lock.current || save.isPending || preparing || unavailable || profileUnavailable || user && profile.isPending && !profile.data) return;
        if (!user) { login(); return; }
        if (profile.isError && profile.data === undefined) { setError('프로필을 다시 불러와주세요.'); return; }
        if (!profile.data) {
            rememberFeedCommentForProfile({ postId, postPublicId, content, images, target, nonce: nonce.current });
            navigate('/my-page?tab=profile'); return;
        }
        const text = content.trim();
        if ((!text && !images.length) || text.length > 1000) { setError('댓글 내용이나 사진을 추가해주세요. 글은 1,000자까지 쓸 수 있어요.'); return; }
        if (!nonce.current) nonce.current = crypto.randomUUID();
        lock.current = true; setError('');
        const parent = target?.parent;
        save.mutate({ edit: target?.edit, parentId: parent?.parentId ?? parent?.id ?? null, replyToId: parent?.id ?? null,
            content: text, images: images.map(image => ({ ...image })), nonce: nonce.current,
            postId, generation: generation.current, session: currentSession().epoch });
    };
    const actions = { onReply: item => choose({ parent: item }), onEdit: item => choose({ edit: item }), onDelete: item => {
        if (remove.isPending || confirmOpen.current) return;
        const session = currentSession().epoch;
        confirmOpen.current = true;
        confirm({ title: '댓글을 삭제할까요?', content: '댓글과 첨부 사진이 공개 화면에서 삭제돼요. 삭제한 댓글은 복원할 수 없어요.',
            onOk: () => { confirmOpen.current = false; remove.mutate({ id: item.id, session }); }, onCancel: () => { confirmOpen.current = false; } });
    }, onReport: item => { if (!user) login(); else { setReportMounted(true); setReportId(item.id); } } };
    const openedProfileAction = useRef(null);
    const runProfileAction = useEffectEvent((item, action) => {
        if (action === 'edit' && item.mine) actions.onEdit(item);
        if (action === 'delete' && item.mine) actions.onDelete(item);
        if (action === 'report' && !item.mine) actions.onReport(item);
    });
    const profileAction = location.state?.profileCommentAction;
    useEffect(() => {
        if (!enabled || unavailable || restored || !focusedRoot || focusedComment?.state !== 'PUBLISHED'
            || !profileAction || openedProfileAction.current === location.key) return;
        const { epoch } = currentSession();
        const frame = requestAnimationFrame(() => {
            if (!isCurrentSession(epoch)) return;
            openedProfileAction.current = location.key;
            runProfileAction(focusedComment, profileAction);
        });
        return () => cancelAnimationFrame(frame);
    }, [enabled, unavailable, focusedRoot, focusedComment, profileAction, location.key, restored]);
    if (config.isError && (!config.data || [401, 403].includes(httpStatusOf(config.error)))) {
        return <DataState compact state="error" title="댓글 상태를 불러오지 못했어요." error={config.error} onRetry={retryReads} retrying={retrying} />;
    }
    if (!enabled) return null;
    return <section ref={listRef} id="comments" className="reserve-feed-comments" aria-labelledby="feed-comments-title" data-discovery-swipe-ignore="true" aria-busy={busy || focused.isFetching || focusedParent.isFetching}>
        <h2 id="feed-comments-title" className="reserve-feed-comment-title">댓글</h2>
        {focusedId && (focused.isError && (!focused.data || focusedUnavailable) || focusedParentUnavailable) && <p className="reserve-feed-note">해당 댓글이 삭제되었거나 현재 볼 수 없어요.</p>}
        {!unavailable && backgroundFailure && <DataState compact state="error" title="댓글을 갱신하지 못했어요." error={backgroundFailure.error} onRetry={retryReads} retrying={retrying} />}
        {unavailable ? <DataState state="error" compact title="댓글을 불러오지 못했어요." error={failure.error} onRetry={retryReads} retrying={retrying} />
            : comments.isPending && !comments.data ? <Bone width="85%" height={44} /> : blockingError ? <DataState state="error" compact title="댓글을 불러오지 못했어요." error={comments.error} onRetry={retryReads} retrying={retrying} />
            : comments.data && !visibleRoots.length && <DataState state="empty" kind="comment" title="아직 댓글이 없어요." style={{ minHeight: 0, padding: '16px 0' }} />}
        {!unavailable && commentsReady && visibleRoots.map(item => {
            const focused = item.id === activeRoot?.id;
            return <CommentItem key={item.id} item={focused ? activeRoot : item} visit={visit}
                focusedReply={focused && focusedComment?.parentId ? focusedComment : undefined} submittedReply={submittedReply} {...actions} />;
        })}
        {!unavailable && hasMore && <Button variant="ghost-sm" size="sm" loading={comments.isFetchingNextPage} onClick={more}>댓글 더 보기</Button>}
        <form id="feed-comment-composer" onSubmit={submit} className="reserve-feed-comment-composer">
            <CommentComposerTarget target={target} onCancel={() => choose(null)} busy={save.isPending} />
            <ChatComposer value={content} onChange={setContent} onSend={submit} inputRef={input} maxLength={1000}
                inputLabel={target?.edit ? '댓글 수정 내용' : target?.parent ? '답글 내용' : '댓글 내용'} placeholder="댓글을 남겨보세요."
                sending={save.isPending || preparing} disabled={save.isPending || preparing || unavailable || profileUnavailable || Boolean(user) && profile.isPending && !profile.data}
                hasAttachments={images.length > 0}
                sendText={!user ? '로그인하고 댓글 쓰기' : profile.isSuccess && !profile.data ? '닉네임 설정하고 댓글 쓰기' : target?.edit ? '수정 저장' : target?.parent ? '답글 남기기' : '댓글 남기기'}
                attachmentError={photoError}
                imageEnabled={photosEnabled} onFilesChange={selectPhotos}
                attachmentOptions={{ disabled: images.length >= maxImages, accept: 'image/jpeg,image/png,image/webp', maxBytes }}
                attachments={images.length > 0 && <CommentAttachments images={images} busy={save.isPending || preparing}
                    onReorder={order => setImages(current => reorderFeedPhotos(current, order))}
                    onRemove={uid => { setPhotoError(''); setImages(current => current.filter(image => { if (image.uid !== uid) return true;
                        if (objectUrls.current.has(image.url)) { URL.revokeObjectURL(image.url); objectUrls.current.delete(image.url); } return false; })); }} />} />
            {error && <p className="reserve-field-error" role="alert">{error}</p>}
            {profile.isError && <RetryButton variant="ghost-sm" onRetry={profile.refetch} loading={profile.isFetching}>프로필 다시 불러오기</RetryButton>}
        </form>
        <Suspense fallback={null}>{reportMounted && <FeedReportModal commentId={reportId} onClose={() => setReportId(null)} />}</Suspense>
    </section>;
}
FeedComments.propTypes = { postId: PropTypes.number.isRequired, postPublicId: PropTypes.string };
