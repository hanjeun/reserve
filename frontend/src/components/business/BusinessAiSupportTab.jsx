import { useState } from 'react';
import PropTypes from 'prop-types';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Bone, DataState, FilterToolbar, SegmentedControl } from '../common';
import PlanDialog, { PlanViewButton } from '../member/PlanDialog';
import StoreAiConversationPreview from './StoreAiConversationPreview';
import StoreAiKnowledgeEditor from './StoreAiKnowledgeEditor';
import useMemberPlan from '../../hooks/useMemberPlan';
import { useMyStores, useQueryParamsState } from '../../hooks';
import { chatKeys } from '../../hooks/queryKeys';
import useWorkspaceAction from '../../hooks/useWorkspaceAction';
import useAuthStore from '../../store/useAuthStore';
import { chatService } from '../../services';

const SEARCH_PARAMS = Object.freeze({ aiSupportStore: '' });
const PANES = [{ value: 'edit', label: '답변 자료' }, { value: 'preview', label: 'AI 대화' }];

function StoreAiWorkspace({ store, knowledge, onSaved }) {
    const [pane, setPane] = useState('edit');
    return <div className={`reserve-chat-intro-editor reserve-store-ai-workspace${pane === 'preview' ? ' is-preview-pane' : ''}`}>
        <div className="reserve-chat-intro-switch">
            <SegmentedControl options={PANES} value={pane} onChange={setPane} aria-label="가게 AI 답변 화면" />
        </div>
        <StoreAiKnowledgeEditor storeId={store.id} knowledge={knowledge} onSaved={onSaved} />
        <StoreAiConversationPreview store={store} revision={knowledge.revision} />
    </div>;
}

StoreAiWorkspace.propTypes = {
    store: PropTypes.object.isRequired,
    knowledge: PropTypes.shape({ revision: PropTypes.string.isRequired, items: PropTypes.array.isRequired }).isRequired,
    onSaved: PropTypes.func.isRequired,
};

export default function BusinessAiSupportTab() {
    const plan = useMemberPlan();
    const [showPlan, setShowPlan] = useState(false);
    const sessionRevision = useAuthStore(state => state.sessionRevision);
    const [{ aiSupportStore }, setParams] = useQueryParamsState(SEARCH_PARAMS);
    const { stores, loading, error, refetch } = useMyStores({ businessOnly: true });
    const store = stores.find(item => String(item.id) === aiSupportStore) ?? stores[0];
    const business = plan.data?.business === true && !plan.data.unlimitedStoreRegistration;
    const canPreview = plan.data?.business === true && plan.data.pro === true && (plan.data.canPreviewStoreFaq ?? business);
    const requestAction = useWorkspaceAction();
    const client = useQueryClient();
    const knowledgeKey = chatKeys.storeAiKnowledge(sessionRevision, store?.id);
    const knowledge = useQuery({ queryKey: knowledgeKey,
        queryFn: ({ signal }) => chatService.getStoreAiKnowledge(store.id, signal),
        enabled: Boolean(store && canPreview && !plan.isError),
        refetchOnWindowFocus: false, retry: false,
    });

    if (plan.isPending || loading) return <Bone height={150} width="100%" />;
    const planError = plan.isError && <DataState state="error" requestType="detail" subject="요금제" error={plan.error}
        onRetry={plan.refetch} retrying={plan.isFetching} />;
    if (plan.isError && (!canPreview || !store || !knowledge.data)) return planError;
    if (!canPreview) {
        return <section className="reserve-plan-registration" aria-label="가게 AI 답변">
            <p>가게 AI 답변은 프로 사업자 계정에서 이용할 수 있어요.</p>
            {business && !plan.data.pro && <>
                <PlanViewButton open={showPlan} onClick={() => setShowPlan(true)} />
                <PlanDialog open={showPlan} onClose={() => setShowPlan(false)} plan={plan.data} />
            </>}
        </section>;
    }
    if (error && !store) return <DataState state="error" kind="store" subject="가게 목록" error={error} onRetry={refetch} />;
    if (!store) return <DataState state="empty" kind="store" title="등록된 가게가 없어요." />;

    // 일시적인 갱신 실패 중에는 작성하던 문답을 보존하고 요금제가 확인될 때까지 편집을 막아요.
    const workspace = <div className={plan.isError ? undefined : 'reserve-chat-intro-tab'}
        hidden={plan.isError} inert={plan.isError || undefined}>
        <FilterToolbar selects={stores.length > 1 ? [{ key: 'store', value: String(store.id),
            onChange: value => requestAction(() => setParams({ aiSupportStore: String(value) })), ariaLabel: 'AI 답변을 관리할 가게', width: 200,
            options: stores.map(item => ({ value: String(item.id), label: item.name })),
        }] : []} onReload={() => requestAction(() => Promise.allSettled([refetch(), plan.refetch(), knowledge.refetch()]))}
        loading={plan.isFetching || knowledge.isFetching} />
        {knowledge.isPending && <output className="reserve-chat-intro-editor reserve-store-ai-workspace"
            aria-label="답변 자료를 불러오는 중" aria-busy="true">
            <div className="reserve-chat-intro-switch" aria-hidden="true"><Bone height={40} borderRadius={12} /></div>
            <div className="reserve-chat-intro-settings" aria-hidden="true"><Bone height={200} borderRadius={16} /></div>
            <div className="reserve-chat-intro-preview" aria-hidden="true"><Bone height={32} width={160} />
                <div className="reserve-chat-intro-device"><Bone height="100%" borderRadius={20} /></div></div>
        </output>}
        {knowledge.isError && <DataState state="error" requestType="detail" kind="message" subject="답변 자료"
            error={knowledge.error} onRetry={knowledge.refetch} retrying={knowledge.isFetching} />}
        {knowledge.data && !knowledge.isError && <StoreAiWorkspace key={`${sessionRevision}:${store.id}`}
            store={store} knowledge={knowledge.data} onSaved={saved => client.setQueryData(knowledgeKey, saved)} />}
    </div>;
    return <>{planError}{workspace}</>;
}
