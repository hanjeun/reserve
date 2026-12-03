import { useId, useState } from 'react';
import PropTypes from 'prop-types';
import { useMutation } from '@tanstack/react-query';
import { Bone, Button, DataState, FilterToolbar, FormField, FormTextArea } from '../common';
import TextLink from '../common/TextLink';
import PlanDialog, { PlanViewButton } from '../member/PlanDialog';
import useMemberPlan from '../../hooks/useMemberPlan';
import { useMyStores, useQueryParamsState } from '../../hooks';
import useAuthStore from '../../store/useAuthStore';
import { chatService } from '../../services';

const SEARCH_PARAMS = Object.freeze({ aiSupportStore: '' });
const MAX_QUESTION = 300;

function FaqPreview({ store }) {
    const inputId = useId();
    const [question, setQuestion] = useState('');
    const preview = useMutation({ mutationFn: text => chatService.previewStoreFaq(store.id, text) });
    const search = event => {
        event.preventDefault();
        if (question.trim() && !preview.isPending) preview.mutate(question.trim());
    };

    return <section className="reserve-store-faq-preview" aria-label={`${store.name} FAQ 미리보기`}>
        <h2>{store.name}</h2>
        <p>가게 FAQ와 현재 공개 중인 가게 글에서 답을 찾아봐요.</p>
        <TextLink to={`/business?tab=chat-intro&chatIntroStore=${store.id}`}>가게 FAQ 관리</TextLink>
        <form onSubmit={search} className="reserve-store-faq-form">
            <FormField label={<label htmlFor={inputId}>미리 볼 질문</label>}>
                <FormTextArea id={inputId} value={question} rows={2} maxLength={MAX_QUESTION} placeholder="예를 들어 주차하려면 어디로 가야 하나요?"
                    onChange={event => { setQuestion(event.target.value); preview.reset(); }} />
            </FormField>
            <Button htmlType="submit" variant="primary" size="sm" disabled={!question.trim()} loading={preview.isPending}>답변 미리보기</Button>
        </form>
        {preview.isError && <p role="alert" className="reserve-field-error">답변을 확인하지 못했어요. 가게와 프로 이용 상태를 확인해주세요.</p>}
        {preview.isSuccess && <div className="reserve-store-faq-answer" role="status">
            {preview.data ? <><strong>{preview.data.question}</strong><p>{preview.data.answer}</p>
                {preview.data.sourceUrl && <TextLink to={preview.data.sourceUrl}>답변 출처 보기</TextLink>}</>
                : <p>사장님이 직접 확인할 문의예요.</p>}
        </div>}
    </section>;
}

FaqPreview.propTypes = { store: PropTypes.shape({ id: PropTypes.number.isRequired, name: PropTypes.string.isRequired }).isRequired };

export default function BusinessAiSupportTab() {
    const plan = useMemberPlan();
    const [showPlan, setShowPlan] = useState(false);
    const sessionRevision = useAuthStore(state => state.sessionRevision);
    const [{ aiSupportStore }, setParams] = useQueryParamsState(SEARCH_PARAMS);
    const { stores, loading, error, refetch } = useMyStores();
    const store = stores.find(item => String(item.id) === aiSupportStore) ?? stores[0];

    if (plan.isPending || loading) return <Bone height={150} width="100%" />;
    if (plan.isError && !plan.data) return <DataState state="error" requestType="detail" subject="요금제" error={plan.error} onRetry={plan.refetch} />;
    if (!plan.data?.business || !plan.data.pro) {
        return <section className="reserve-plan-registration" aria-label="가게 FAQ 답변">
            <p>가게 FAQ 답변 미리보기는 프로 사업자 계정에서 이용할 수 있어요.</p>
            {plan.data?.business && <>
                <PlanViewButton open={showPlan} onClick={() => setShowPlan(true)} />
                <PlanDialog open={showPlan} onClose={() => setShowPlan(false)} plan={plan.data} />
            </>}
        </section>;
    }
    if (error && !store) return <DataState state="error" kind="store" subject="가게 목록" error={error} onRetry={refetch} />;
    if (!store) return <DataState state="empty" kind="store" title="등록된 가게가 없어요." />;

    return <div className="reserve-chat-intro-tab">
        <FilterToolbar selects={stores.length > 1 ? [{ key: 'store', value: String(store.id),
            onChange: value => setParams({ aiSupportStore: String(value) }), ariaLabel: 'FAQ 답변을 미리 볼 가게', width: 200,
            options: stores.map(item => ({ value: String(item.id), label: item.name })),
        }] : []} onReload={() => Promise.allSettled([refetch(), plan.refetch()])} loading={plan.isFetching} />
        <FaqPreview key={`${sessionRevision}:${store.id}`} store={store} />
    </div>;
}
