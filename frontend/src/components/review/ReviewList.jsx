import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Rate } from 'antd';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useLocation, useNavigate, useNavigationType } from 'react-router-dom';
import { DataState, ReviewCardSkeleton } from '../common';
import { StarFilled } from '../common/icons';
import LoadingStatus from '../common/LoadingStatus';
import ReviewEditorSkeleton from './ReviewEditorSkeleton';
import Pagination from '../common/Pagination';
import ReviewEditor from './ReviewEditor';
import ReviewRows from './ReviewRows';
import { updateStoreReviewPages } from './reviewPageUpdates';
import { ReviewPhotoOverview } from './ReviewPhotos';
import reviewService from '../../services/reviewService';
import { pathFromLocation, saveRedirect } from '../../utils/redirect';
import { handleApiError } from '../../utils/errorHandler';
import { useMessage } from '../../hooks';
import useReducedMotion from '../../hooks/useReducedMotion';
import { reviewKeys } from '../../hooks/queryKeys';
import { useFeedProfile } from '../../hooks/feedQueries';
import { invalidateReviewData } from '../../hooks/invalidateAfterWrite';
import { currentSession, isCurrentSession } from '../../api/sessionScope';
import useAuthStore from '../../store/useAuthStore';
import { httpStatusOf } from '../../utils/listErrorMessage';
import { isReadAccessDenied } from '../../hooks/liveUpdateQueries';
import { savedReviewPosition } from '../../utils/storeReviewNavigation';

const ServiceReportForm = lazy(() => import('../report/ServiceReportForm'));
const NO_REVIEWS = [];
const REVIEW_PAGE_SIZE = 10;

const ReviewList = ({
    storeId,
    completedReservation = null,
    completedReservationError = null,
    completedReservationRetrying = false,
    onCompletedReservationRetry,
    autoOpenWrite = false,
    focusReviewId = null,
    reviewNavigationKey,
    onRatingLoad,
    ratingSummary,
    isPC = false,
}) => {
    const user = useAuthStore(state => state.user);
    const navigate = useNavigate();
    const location = useLocation();
    const navigationType = useNavigationType();
    const { message } = useMessage();
    const queryClient = useQueryClient();
    const reducedMotion = useReducedMotion();
    const [writtenReservation, setWrittenReservation] = useState(null);
    const [dismissed, setDismissed] = useState(null);
    const [createdId, setCreatedId] = useState(null);
    const [report, setReport] = useState(null);
    const [pageSelection, setPageSelection] = useState(null);
    const editor = useRef(null);
    const unavailable = useRef(null);
    const missingReview = useRef(null);
    const cards = useRef(new Map());
    const scrolled = useRef(null);
    const section = useRef(null);

    const targetReviewId = focusReviewId ?? (autoOpenWrite ? completedReservation?.reviewId : null);
    const storeQueryKey = reviewKeys.byStore(storeId);
    const pageScope = `${storeId}:${targetReviewId ?? ''}:${reviewNavigationKey ?? ''}`;
    const selection = pageSelection?.scope === pageScope ? pageSelection : null;
    const page = selection?.page ?? 1;
    const cursor = selection?.cursor;
    const firstQueryKey = targetReviewId == null ? storeQueryKey : [...storeQueryKey, 'focused', targetReviewId];
    const { data: loadedReviews, isLoading: loading, isError, error, isFetching, refetch,
        hasNextPage } = useInfiniteQuery({
        // 리뷰 작성·편집·반응이 갱신하는 가게별 pages 캐시를 공유한다.
        queryKey: page === 1 ? firstQueryKey : [...reviewKeys.storePages(storeId), page, cursor],
        queryFn: async ({ signal, pageParam }) => {
            const data = await reviewService.getReviewsByStore(storeId, signal, {
                limit: REVIEW_PAGE_SIZE, ...(pageParam ?? (page === 1 ? { focusId: targetReviewId } : { page: page - 1 })),
            });
            return Array.isArray(data) ? { content: data, next: null } : data ?? { content: NO_REVIEWS, next: null };
        },
        initialPageParam: cursor ?? null,
        getNextPageParam: page => page.next ?? undefined,
        enabled: !!storeId,
    });
    const reviews = loadedReviews?.pages[0]?.content ?? NO_REVIEWS;

    const reviewCount = ratingSummary?.reviewCount || reviews.length;
    const pageExtent = hasNextPage ? page * REVIEW_PAGE_SIZE + 1
        : (page - 1) * REVIEW_PAGE_SIZE + Math.max(page > 1 ? 1 : 0, reviews.length);
    const paginationTotal = Math.max(reviewCount, pageExtent);
    if (page > 1 && loadedReviews && !isFetching && !isError && !reviews.length) setPageSelection(null);
    const rating = ratingSummary?.reviewCount ? ratingSummary.rating
        : reviews.length ? reviews.reduce((sum, review) => sum + review.rating, 0) / reviews.length : null;
    const averageRating = rating?.toFixed(1);
    useEffect(() => {
        onRatingLoad?.({ avg: averageRating ? Number(averageRating) : null, count: reviewCount });
    }, [averageRating, reviewCount, onRatingLoad]);
    const reservationId = completedReservation?.reservationId;
    const draftKey = [user?.id, reviewNavigationKey, reservationId].join(':');
    const canWrite = Boolean(reservationId && !completedReservation.reviewId && !completedReservation.reviewWritten && writtenReservation !== draftKey);
    const showEditor = canWrite && dismissed !== draftKey;
    const { data: profile, error: profileError, isLoading: profileLoading } = useFeedProfile(Boolean(user?.id && showEditor));
    const reviewProfile = !isReadAccessDenied(profileError) && ['PUBLIC', 'MEMBERS'].includes(profile?.visibility) ? profile : null;
    const unavailableWrite = autoOpenWrite && !completedReservationRetrying && !completedReservationError
        && (!completedReservation || completedReservation.reviewWritten) && targetReviewId == null && writtenReservation !== draftKey;
    const missingTarget = page === 1 && targetReviewId != null && loadedReviews != null && !isFetching && !isError
        && !reviews.some(review => review.id === targetReviewId);
    const targetKey = targetReviewId != null ? `${storeId}:review:${targetReviewId}` : `${storeId}:${reviewNavigationKey}:write:${reservationId}`;
    useEffect(() => {
        if (targetReviewId == null && !autoOpenWrite) { scrolled.current = null; return undefined; }
        if (page !== 1 || loading || isError || scrolled.current === targetKey) return undefined;
        if (targetReviewId != null && navigationType === 'POP' && savedReviewPosition(location)) {
            scrolled.current = targetKey;
            return undefined;
        }
        const target = targetReviewId != null ? cards.current.get(targetReviewId) ?? missingReview.current
            : autoOpenWrite && (editor.current ?? unavailable.current);
        if (!target) return undefined;
        const view = target.ownerDocument.defaultView;
        const frame = view.requestAnimationFrame(() => {
            if (!target.isConnected) return;
            scrolled.current = targetKey;
            target.focus({ preventScroll: true });
            target.scrollIntoView({ behavior: reducedMotion ? 'instant' : 'smooth', block: 'start' });
        });
        return () => view.cancelAnimationFrame(frame);
    }, [autoOpenWrite, isError, loading, location, missingTarget, navigationType, page, profileLoading, reducedMotion, reviews, showEditor, targetKey, targetReviewId, unavailableWrite]);
    const createMutation = useMutation({
        mutationFn: ({ payload, files }) => files.length ? reviewService.createReview(payload, files) : reviewService.createReview(payload),
        onSuccess: async (created, { epoch, key, targetStore }) => {
            if (!await updateStoreReviewPages(queryClient, targetStore, epoch, (old, index) => {
                const otherReviews = old.filter(row => row.id !== created.id);
                return index === 0 ? [created, ...otherReviews].slice(0, REVIEW_PAGE_SIZE) : otherReviews;
            })) return;
            void queryClient.invalidateQueries({ queryKey: reviewKeys.storePages(targetStore), refetchType: 'none' });
            setPageSelection(null);
            setCreatedId(created.id);
            setWrittenReservation(key);
            void invalidateReviewData(queryClient);
            message.success('리뷰가 등록됐어요.');
        },
        onError: (failure, { epoch, key, targetStore }) => {
            if (!isCurrentSession(epoch)) return;
            if (httpStatusOf(failure) === 409) {
                setWrittenReservation(key);
                void invalidateReviewData(queryClient);
                void queryClient.invalidateQueries({ queryKey: reviewKeys.byStore(targetStore) });
            }
            handleApiError(failure, message);
        },
    });

    const requireLogin = () => {
        saveRedirect(pathFromLocation(location));
        navigate('/login', { state: { from: location } });
    };

    const listLoading = <LoadingStatus aria-label="리뷰를 불러오는 중" aria-busy="true"><ReviewCardSkeleton count={isPC ? 4 : 3} /></LoadingStatus>;
    if (page === 1 && loading) return listLoading;
    if (isError && (page === 1 && loadedReviews == null || isReadAccessDenied(error))) {
        return <DataState state="error" kind="review" subject="리뷰" error={error} onRetry={refetch} retrying={isFetching} />;
    }

    const photos = reviews.flatMap(review => review.photos ?? []).slice(0, 10);
    const activeReport = report && isCurrentSession(report.epoch) ? report : null;
    return (
        <div className="reserve-reviews reserve-review-scroll-target" ref={section}>
            {isError && <DataState compact state="error" kind="review" title={loadedReviews ? '리뷰를 갱신하지 못했어요.' : '리뷰를 불러오지 못했어요.'}
                error={error} onRetry={refetch} retrying={isFetching} />}
            {completedReservationError && <DataState state="error" kind="review" requestType="detail" subject="리뷰 작성 가능 예약"
                title="리뷰 작성 가능 예약을 확인하지 못했어요." error={completedReservationError} onRetry={onCompletedReservationRetry}
                retrying={completedReservationRetrying} compact />}
            {missingTarget && <p ref={missingReview} role="status" tabIndex={-1} className="reserve-review-scroll-target reserve-store-section-target reserve-review-muted">
                이 가게에서 해당 리뷰를 볼 수 없어요.
            </p>}
            {unavailableWrite && <p ref={unavailable} tabIndex={-1} className="reserve-review-scroll-target reserve-store-section-target reserve-review-muted">
                {completedReservation?.reviewWritten ? '이미 리뷰를 작성한 예약이에요.' : '이 예약의 리뷰 작성 가능 상태를 내 예약에서 확인해주세요.'}
            </p>}
            {showEditor && profileLoading && <ReviewEditorSkeleton />}
            {showEditor && !profileLoading && <ReviewEditor key={draftKey} profile={reviewProfile} editorRef={editor}
                reservationDate={completedReservation?.reservationDate}
                submitting={createMutation.isPending} onCancel={() => setDismissed(draftKey)}
                onSubmit={(payload, files) => createMutation.mutate({
                    payload: { reservationId, ...payload }, files, key: draftKey, epoch: currentSession().epoch, targetStore: storeId,
                })} />}
            {reviewCount > 0 && <div className="reserve-review-summary">
                <span className="reserve-review-score">{averageRating}</span>
                <div>
                    <Rate aria-label={'평균 ' + averageRating + '점'} character={<StarFilled aria-hidden="true" />}
                        disabled allowHalf value={Number(averageRating)} className="reserve-review-stars" />
                    <div className="reserve-review-muted">리뷰 {reviewCount}개</div>
                </div>
            </div>}
            {photos.length > 0 && <ReviewPhotoOverview key={storeId} photos={photos} isPC={isPC} />}
            {loading ? listLoading : (loadedReviews || !isError) && <ReviewRows key={'reviews:' + storeId}
                reviews={reviews} storeId={storeId} memberId={user?.id} createdId={createdId}
                cardRefs={cards} onLogin={requireLogin} onReport={id => setReport({ id, open: true, epoch: currentSession().epoch })} />}
            {paginationTotal > REVIEW_PAGE_SIZE && <nav className="reserve-feed-pagination" aria-label="리뷰 페이지">
                <Pagination current={page} pageSize={REVIEW_PAGE_SIZE} total={paginationTotal} showSizeChanger={false}
                    size={isPC ? 'default' : 'small'} showLessItems={!isPC} onChange={next => {
                        // 작성·삭제로 마지막 행이 달라진 경우에는 이전 커서로 리뷰를 건너뛰지 않는다.
                        const boundary = loadedReviews?.pages[0]?.next;
                        const adjacent = next === page + 1 && !isFetching && !isError
                            && boundary?.beforeDate && boundary.beforeId != null && boundary.beforeId === reviews.at(-1)?.id;
                        setPageSelection({ scope: pageScope, page: next, cursor: adjacent ? boundary : null });
                        section.current?.scrollIntoView?.({ behavior: reducedMotion ? 'instant' : 'smooth', block: 'start' });
                    }} />
            </nav>}
            {activeReport && <Suspense fallback={null}>
                <ServiceReportForm target={{ type: 'REVIEW', id: activeReport.id }} open={activeReport.open}
                    onClose={() => setReport(current => ({ ...current, open: false }))} afterClose={() => setReport(null)} />
            </Suspense>}
        </div>
    );
};

export default ReviewList;
