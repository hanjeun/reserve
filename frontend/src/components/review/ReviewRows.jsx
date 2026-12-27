import { useEffect, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import AnimatedContent from '../common/AnimatedContent';
import DataState from '../common/DataState';
import ReviewEditorSkeleton from './ReviewEditorSkeleton';
import ReviewCard from './ReviewCard';
import ReviewEditor from './ReviewEditor';
import { updateOwnerReviewPages } from './reviewPageUpdates';
import { currentSession, isCurrentSession } from '../../api/sessionScope';
import { useMessage } from '../../hooks';
import { useFeedProfile } from '../../hooks/feedQueries';
import { invalidateReviewData } from '../../hooks/invalidateAfterWrite';
import { isReadAccessDenied } from '../../hooks/liveUpdateQueries';
import { reviewCommentsKey, updateReviewInteractions } from '../../hooks/reviewInteractions';
import useReducedMotion from '../../hooks/useReducedMotion';
import reviewService from '../../services/reviewService';
import { handleApiError } from '../../utils/errorHandler';

const EXIT_MS = 200;

export default function ReviewRows({ reviews, memberId, storeId, linked = false, cardRefs, createdId, onLogin, onReport,
    emptyTitle = '아직 리뷰가 없어요. 첫 번째 리뷰를 남겨보세요!' }) {
    const client = useQueryClient();
    const { message, confirm } = useMessage();
    const reducedMotion = useReducedMotion();
    const localCards = useRef(new Map());
    const cards = cardRefs ?? localCards;
    const restoreFocus = useRef(null);
    const timers = useRef(new Map());
    const [exits, setExits] = useState([]);
    // 조회가 갱신돼도 작성 중인 내용과 확인한 사진 목록의 버전을 함께 유지해요.
    const [editingReview, setEditingReview] = useState(null);
    const editingId = editingReview?.id;
    const { data: profile, error, isLoading } = useFeedProfile(memberId != null && editingId != null);
    const visibleProfile = !isReadAccessDenied(error) && ['PUBLIC', 'MEMBERS'].includes(profile?.visibility) ? profile : null;

    useEffect(() => {
        const active = timers.current;
        return () => { active.forEach(clearTimeout); active.clear(); };
    }, []);
    useEffect(() => {
        if (isLoading) return;
        if (editingId != null) cards.current.get(editingId)?.querySelector('[aria-label="리뷰 제목"]')?.focus({ preventScroll: true });
        else if (restoreFocus.current != null) {
            cards.current.get(restoreFocus.current)?.querySelector('.reserve-feed-more')?.focus({ preventScroll: true });
            restoreFocus.current = null;
        }
    }, [cards, editingId, isLoading]);

    const onError = (failure, { epoch }) => {
        if (!isCurrentSession(epoch)) return;
        if (failure.status === 409) void invalidateReviewData(client);
        handleApiError(failure, message);
    };
    const edit = useMutation({
        mutationFn: ({ id, payload, files, removed }) => reviewService.updateReview(id, payload, files, removed),
        onSuccess: async (saved, { id, epoch, targetStore }) => {
            if (!await updateOwnerReviewPages(client, targetStore, memberId, epoch, id, saved)) return;
            void invalidateReviewData(client);
            message.success('리뷰가 수정됐어요.');
            setEditingReview(current => current?.id === id ? null : current);
        },
        onError,
    });
    const remove = useMutation({
        mutationFn: ({ id, expectedVersion }) => expectedVersion == null
            ? reviewService.deleteReview(id) : reviewService.deleteReview(id, expectedVersion),
        onSuccess: async (_, { id, epoch, targetStore }) => {
            if (!isCurrentSession(epoch)) return;
            const index = reviews.findIndex(review => review.id === id);
            const height = cards.current.get(id)?.getBoundingClientRect().height;
            if (!reducedMotion && index >= 0 && height > 0) {
                setExits(previous => [...previous, { id, index, height }]);
                timers.current.set(id, setTimeout(() => {
                    setExits(previous => previous.filter(exit => exit.id !== id));
                    timers.current.delete(id);
                }, EXIT_MS));
            }
            if (!await updateOwnerReviewPages(client, targetStore, memberId, epoch, id, null)) return;
            void invalidateReviewData(client);
            message.success('리뷰가 삭제됐어요.');
        },
        onError,
    });
    const confirmDeletion = ({ id, editVersion }, targetStore) => {
        const { epoch } = currentSession();
        confirm({
            title: '리뷰를 삭제할까요?', content: '등록한 리뷰와 사진이 삭제돼요. 같은 예약에는 리뷰를 다시 쓸 수 없어요.',
            okText: '삭제하기', okButtonProps: { danger: true },
            onOk: () => { if (isCurrentSession(epoch)) return remove.mutateAsync({ id, expectedVersion: editVersion, epoch, targetStore }); },
        });
    };
    const rows = reviews.map(review => ({ id: review.id, review }));
    if (!reducedMotion) for (const exit of exits) {
        if (!reviews.some(review => review.id === exit.id)) rows.splice(exit.index, 0, exit);
    }
    if (!rows.length) return <DataState state="empty" kind="review" title={emptyTitle} />;

    return <div className="reserve-feed-list reserve-review-list">
        {rows.map(({ id, review, height }) => {
            if (!review) return <div key={id} aria-hidden="true" className="reserve-review-removal"
                style={{ '--review-row-height': height + 'px' }} />;
            const mine = memberId != null && (review.mine ?? memberId === review.memberId);
            const editing = mine && editingId === id;
            const targetStore = storeId ?? review.storeId;
            const cardRef = node => { if (node) cards.current.set(id, node); else cards.current.delete(id); };
            return <AnimatedContent key={id} className="reserve-review-list-row" motionKey={id + (editing ? ':edit' : ':read')}
                ready={!editing || !isLoading} animateOnMount={createdId === id}>
                {editing ? <div className="reserve-review-edit-item">
                    {isLoading ? <ReviewEditorSkeleton editing />
                        : <ReviewEditor review={editingReview} profile={visibleProfile} editorRef={cardRef}
                            submitting={edit.isPending} onCancel={() => setEditingReview(null)}
                            onSubmit={(payload, files, removed) => edit.mutate({
                                id, payload: editingReview.editVersion ? { ...payload, expectedVersion: editingReview.editVersion } : payload,
                                files, removed, epoch: currentSession().epoch, targetStore,
                            })} />}
                </div> : <ReviewCard review={review} cardRef={cardRef} mine={mine} signedIn={memberId != null} showStore={linked}
                    onEdit={() => { restoreFocus.current = id; setEditingReview(review); }} onDelete={() => confirmDeletion(review, targetStore)}
                    onLogin={onLogin} onReport={onReport} commentsKey={reviewCommentsKey(targetStore, id, review.authorAlias)}
                    onInteractions={(reviewId, changes) => updateReviewInteractions(client, targetStore, memberId, reviewId, changes)} />}
            </AnimatedContent>;
        })}
    </div>;
}
ReviewRows.propTypes = {
    reviews: PropTypes.array.isRequired, memberId: PropTypes.oneOfType([PropTypes.number, PropTypes.string]),
    storeId: PropTypes.number, linked: PropTypes.bool, cardRefs: PropTypes.object, createdId: PropTypes.number,
    onLogin: PropTypes.func, onReport: PropTypes.func, emptyTitle: PropTypes.string,
};
