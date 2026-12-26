import reviewService from '../../services/reviewService';
import searchService from '../../services/searchService';
import { isEditVersion } from '../../utils/assistantEditVersion';
import { eligibleMemberRow, memberTaskCurrent, readMemberProfile } from './assistantMemberActions';

const changed = () => new Error('예약이나 리뷰가 바뀌었어요. 목록에서 다시 선택해 주세요.');
const checkedVersion = review => {
    if (!isEditVersion(review?.editVersion)) {
        throw Object.assign(new Error('리뷰의 최신 상태를 확인할 수 없어요. 내 리뷰에서 다시 확인해 주세요.'),
            { missingEditVersion: true });
    }
    return review.editVersion;
};
const matches = (a, b, fields) => fields.every(key => a?.[key] === b?.[key]);
const ownReview = (review, row) => review?.mine === true && !review.moderationHidden
    && Number.isSafeInteger(review.id) && review.id > 0 && review.reservationId === row.id
    && matches(review, row, ['storeId', 'storePublicId', 'memberId']) && Array.isArray(review.photos);

export async function readReviewContext(scope, row, operation, signal, needProfile) {
    const check = () => {
        if (signal.aborted || !memberTaskCurrent(scope)) throw new DOMException('확인 시간이 지났어요.', 'AbortError');
    };
    check();
    if (!eligibleMemberRow(scope, row) || scope.kind !== 'review'
        || (scope.task.operation && scope.task.operation !== operation)
        || !(row.reviewId ? ['edit', 'delete'].includes(operation) : operation === 'create')) throw changed();
    const reservation = await searchService.reservation(row.id, signal);
    check();
    // 예약 상세에는 목록의 reviewId가 없을 수 있어 예약별 본인 리뷰로 다시 확인해요.
    if (!reservation || reservation.personalInfoHidden || !matches(reservation, row,
        ['id', 'memberId', 'storeId', 'storePublicId', 'storeName', 'status', 'reservationDate', 'reservationTime', 'guestCount'])
        || reservation.reviewId != null && reservation.reviewId !== row.reviewId) throw changed();

    let review = null;
    if (operation === 'create') {
        if (reservation.reviewWritten || (await reviewService.canWriteReview(row.id))?.canWrite !== true) throw changed();
    } else {
        review = await reviewService.getReviewByReservation(row.id);
        if (!ownReview(review, row) || review.id !== row.reviewId) throw changed();
        checkedVersion(review);
    }
    check();
    const profile = needProfile ? await readMemberProfile(scope, signal) : null;
    return { review, profile: ['PUBLIC', 'MEMBERS'].includes(profile?.visibility) ? profile : null };
}

export function sameReviewContext(before, after, withAccount) {
    if (withAccount && !matches(before.profile, after.profile, ['publicId', 'nickname', 'avatarUrl', 'visibility'])) return false;
    const a = before.review, b = after.review;
    if (!a || !b) return a === b;
    return matches(a, b, ['id', 'editVersion', 'rating', 'title', 'content', 'authorAlias', 'ownerReply', 'ownerRepliedAt'])
        && a.photos.length === b.photos.length && a.photos.every((photo, index) => b.photos[index].id === photo.id);
}

export function authorAliasFor(review, payload) {
    return Object.hasOwn(payload, 'authorAlias') ? payload.authorAlias || null : review?.authorAlias ?? null;
}

export async function submitReview(row, original, { operation, payload, files, removed }) {
    if (operation === 'create' ? original || row.reviewId
        : !['edit', 'delete'].includes(operation) || !ownReview(original, row) || original.id !== row.reviewId) throw changed();
    if (operation === 'delete') {
        const response = await reviewService.deleteReview(original.id, checkedVersion(original));
        return { confirmed: response == null, saved: null };
    }
    const saved = original
        ? await reviewService.updateReview(original.id, { ...payload, expectedVersion: checkedVersion(original) }, files, removed)
        : await reviewService.createReview({ ...payload, reservationId: row.id }, files);
    const retained = original?.photos.filter(photo => !removed.includes(photo.id)) ?? [];
    const order = payload.photoOrder ?? [...retained.map(photo => 'e' + photo.id), ...files.map((_, index) => 'n' + index)];
    const confirmed = ownReview(saved, row) && (!original || saved.id === original.id)
        && matches(saved, payload, ['rating', 'title', 'content']) && (saved.authorAlias ?? null) === authorAliasFor(original, payload)
        && saved.photos.length === order.length && order.every((token, index) =>
            token.startsWith('n') || 'e' + saved.photos[index].id === token);
    return { confirmed, saved };
}
