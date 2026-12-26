import { useRef, useState } from 'react';
import PropTypes from 'prop-types';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { currentSession, isCurrentSession } from '../../api/sessionScope';
import { invalidateReviewData } from '../../hooks/invalidateAfterWrite';
import { reviewKeys } from '../../hooks/queryKeys';
import useMessage from '../../hooks/useMessage';
import { isResponseUnconfirmed } from '../../utils/errorHandler';
import Button from '../common/Button';
import DataState from '../common/DataState';
import ReviewEditor from '../review/ReviewEditor';
import ReviewEditorSkeleton from '../review/ReviewEditorSkeleton';
import { updateOwnerReviewPages } from '../review/reviewPageUpdates';
import { memberSessionCurrent } from './assistantMemberActions';
import { authorAliasFor, readReviewContext, sameReviewContext, submitReview } from './assistantReviewActions';
import useMemberConfirmation from './useMemberConfirmation';

const actions = {
    create: ['리뷰를 등록할까요?', '등록하기', '리뷰를 등록했어요.'],
    edit: ['리뷰를 수정할까요?', '수정하기', '리뷰를 수정했어요.'],
    delete: ['리뷰를 삭제할까요?', '삭제하기', '리뷰를 삭제했어요.'],
};

export default function AssistantMemberReview({ scope, choice, onBack }) {
    const { memberId, revision, task } = scope;
    const { item, operation } = choice;
    const deleting = operation === 'delete';
    const client = useQueryClient();
    const { message } = useMessage();
    const { ask, current, signal } = useMemberConfirmation(scope);
    const lock = useRef(false);
    const [busy, setBusy] = useState(false);
    const [notice, setNotice] = useState('');
    const query = useQuery({
        queryKey: ['assistant', memberId, revision, 'review', task.expiresAt, item.id, item.reviewId, operation],
        queryFn: context => readReviewContext(scope, item, operation, context.signal, !deleting),
        retry: false, gcTime: 0, staleTime: Infinity, refetchOnWindowFocus: false,
    });
    const back = <Button variant="ghost-sm" disabled={busy} onClick={onBack}>목록으로</Button>;
    if (query.isPending) return <ReviewEditorSkeleton editing={Boolean(item.reviewId)} />;
    if (query.error || !query.data) return <>
        <DataState compact state="error" subject="리뷰 정보" error={query.error} onRetry={query.refetch}
            title={query.error?.missingEditVersion ? query.error.message : undefined} />
        {back}
    </>;
    const { review, profile } = query.data;
    const submit = async (payload = {}, files = [], removed = []) => {
        if (!current() || lock.current) return;
        lock.current = true;
        setBusy(true);
        const { epoch } = currentSession();
        const [title, okText, success] = actions[operation];
        const alias = authorAliasFor(review, payload);
        const withAccount = !deleting && !alias;
        const photoCount = (review?.photos.length ?? 0) - removed.length + files.length;
        let submitted = false;
        const uncertain = '처리 결과를 확인하지 못했어요. 내 리뷰를 먼저 확인해 주세요.';
        try {
            const approved = await ask({
                title, okText, okButtonProps: { danger: deleting },
                content: <div className="sentry-block">
                    <p>{item.storeName} · {item.reservationDate}</p>
                    <p>{deleting ? review.title : payload.title} · {deleting ? review.rating : payload.rating}점 · 사진 {photoCount}장</p>
                    {deleting ? <p>리뷰와 사진이 삭제돼요. 같은 예약에는 리뷰를 다시 쓸 수 없어요.</p>
                        : <><p>{payload.content}</p><p>{alias || profile?.nickname || '리저브 이용자'} 이름으로 공개해요.</p></>}
                </div>,
            });
            if (!approved || !current()) return;
            const latest = await readReviewContext(scope, item, operation, signal(), withAccount);
            if (!current()) return;
            if (!sameReviewContext(query.data, latest, withAccount)) {
                setNotice('리뷰나 작성자 정보가 바뀌었어요. 목록에서 다시 선택해 주세요.');
                return;
            }
            submitted = true;
            const result = await submitReview(item, review, { operation, payload, files, removed });
            if (!isCurrentSession(epoch) || !memberSessionCurrent(scope)) return;
            if (!result.confirmed) {
                if (current()) setNotice(uncertain);
                return;
            }
            if (review) await updateOwnerReviewPages(client, item.storeId, memberId, epoch, review.id, result.saved);
            if (current()) {
                message.success(success);
                onBack();
            }
        } catch (error) {
            if (!current() || error?.isStaleSession || error?.name === 'AbortError') return;
            setNotice(submitted && isResponseUnconfirmed(error) ? uncertain : error.message || '리뷰를 처리하지 못했어요.');
        } finally {
            if (submitted && isCurrentSession(epoch) && memberSessionCurrent(scope)) {
                void client.invalidateQueries({ queryKey: reviewKeys.byStore(item.storeId) });
                void invalidateReviewData(client);
            }
            lock.current = false;
            if (current()) setBusy(false);
        }
    };
    return <>
        <strong>{item.storeName}</strong>
        {deleting ? <>
            <p>{item.reservationDate} · {review.title}</p><p>{review.content}</p>
            <div className="reserve-messenger-ai-preference-actions">
                {back}
                <Button variant="ghost-sm-danger" loading={busy} onClick={() => submit()}>리뷰 삭제</Button>
            </div>
        </> : <ReviewEditor profile={profile} review={review} reservationDate={item.reservationDate}
            onCancel={onBack} onSubmit={submit} submitting={busy} />}
        {notice && <p role="alert">{notice}</p>}
    </>;
}

AssistantMemberReview.propTypes = {
    scope: PropTypes.object.isRequired, choice: PropTypes.object.isRequired, onBack: PropTypes.func.isRequired,
};
