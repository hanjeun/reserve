import { lazy, Suspense, useLayoutEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Modal } from 'antd';
import PropTypes from 'prop-types';
import { isCurrentSession } from '../../api/sessionScope';
import { chatKeys, storeKeys } from '../../hooks/queryKeys';
import { storeNewsKeys, invalidateStoreNews, useStoreNewsConfig } from '../../hooks/storeNewsQueries';
import useChatIntro from '../../hooks/useChatIntro';
import useMemberPlan from '../../hooks/useMemberPlan';
import useMessage from '../../hooks/useMessage';
import useWorkspaceAction from '../../hooks/useWorkspaceAction';
import chatService from '../../services/chatService';
import storeNewsService from '../../services/storeNewsService';
import { isNewsRevision } from '../../utils/assistantEditVersion';
import useAuthStore from '../../store/useAuthStore';
import { currentTask } from '../../utils/assistantTasks';
import { feedTotal } from '../../utils/feed';
import { benefitReviewLabel, canManageStoreNews, storeNewsPeriodLabel, storeNewsTypeLabel } from '../../utils/storeNews';
import Button from '../common/Button';
import DataState from '../common/DataState';
import FormModal from '../common/FormModal';
import FormSelect from '../common/FormSelect';
import Pagination from '../common/Pagination';
import TextLink from '../common/TextLink';
import FeedItemMenu from '../feed/FeedItemMenu';
import AssistantReservationSkeleton from './AssistantReservationSkeleton';
import { assistantOwnedStores, matchesStoreTask } from './assistantOwnedStores';

const StoreNewsEditor = lazy(() => import('../store-news/StoreNewsEditor'));
const StoreAiKnowledgeEditor = lazy(() => import('../business/StoreAiKnowledgeEditor'));
const ChatIntroPreview = lazy(() => import('./ChatIntroPreview'));
const options = { retry: false, gcTime: 0, staleTime: 0, refetchOnWindowFocus: false };
const loading = <AssistantReservationSkeleton label="관리할 내용 확인 중" compact />;
const pageSize = 5;
const scopeProps = { scope: PropTypes.object.isRequired, store: PropTypes.object.isRequired };
const validNews = (item, storeId) => item?.storeId === storeId && Number.isSafeInteger(item.id) && item.id > 0
    && isNewsRevision(item.revision) && ['PUBLISHED', 'ENDED', 'HIDDEN'].includes(item.state);
const validKnowledge = data => typeof data?.revision === 'string' && data.revision.length > 0
    && Array.isArray(data.items) && data.items.length <= 10 && data.autoReplyEnabled == null;
const newsLabel = item => item.state === 'HIDDEN' ? '관리자 숨김' : item.state === 'ENDED' ? '기간 종료'
    : [storeNewsPeriodLabel(item.periodStatus), benefitReviewLabel(item.benefitState)].filter(Boolean).join(' · ');

function Failure({ query, subject }) {
    return <DataState compact state="error" subject={subject} error={query.error}
        onRetry={query.refetch} retrying={query.isFetching} />;
}
Failure.propTypes = { query: PropTypes.object.isRequired, subject: PropTypes.string.isRequired };

function News({ scope, store }) {
    const { memberId, revision, active, onEditing, task } = scope;
    const client = useQueryClient();
    const [confirmModal, holder] = Modal.useModal();
    const { confirm, message } = useMessage({ confirmModal });
    const [page, setPage] = useState(1);
    const [editor, setEditor] = useState();
    const [result, setResult] = useState('');
    const dialog = useRef(null);
    useLayoutEffect(() => () => { dialog.current = null; }, []);
    const config = useStoreNewsConfig(active);
    const enabled = active && config.data?.enabled === true && !config.isError;
    const managed = useQuery({
        ...options, queryKey: [...storeNewsKeys.stores(), 'assistant', memberId, revision], enabled,
        queryFn: async ({ signal }) => {
            if (!matchesStoreTask(scope)) throw new Error('Expired store task');
            const items = await storeNewsService.stores(signal);
            if (!matchesStoreTask(scope)) throw new Error('Expired store task');
            return (Array.isArray(items) ? items : items.content).map(({ id }) => id);
        },
    });
    const params = { page: page - 1, size: pageSize, storeId: store.id, state: 'MANAGED' };
    const list = useQuery({
        ...options, queryKey: [...storeNewsKeys.mine(params), 'assistant', memberId, revision], enabled,
        queryFn: async ({ signal }) => {
            if (!matchesStoreTask(scope)) throw new Error('Expired store task');
            const data = await storeNewsService.mine(params, signal);
            if (!matchesStoreTask(scope) || !Array.isArray(data.content)) throw new Error('Invalid news result');
            const rows = data.content.filter(item => item.state !== 'DELETED');
            if (!rows.every(item => validNews(item, store.id))) throw new Error('Invalid store for news');
            return { total: feedTotal(data), rows: rows.map(({ id, revision, title, state, newsType, benefitState, periodStatus }) =>
                ({ id, revision, title, state, newsType, benefitState, periodStatus })) };
        },
    });
    const open = item => {
        if (!matchesStoreTask(scope) || !managed.data?.includes(store.id) || dialog.current
            || item && item.state === 'HIDDEN') return;
        setResult('');
        setEditor({ id: item?.id });
        onEditing?.(true);
    };
    const close = () => { setEditor(null); onEditing?.(false); };
    const saved = item => {
        close();
        if (!matchesStoreTask(scope)) return;
        if (item?.storeId !== store.id) setResult('저장한 가게에서 소식을 확인해 주세요.');
        else if (item.state === 'DRAFT') setResult('가게 소식을 임시저장했어요.');
        else if (item.benefitState === 'PENDING') setResult('혜택을 신청했어요. 관리자 승인을 기다리고 있어요.');
        else setResult('저장한 소식의 공개 상태를 가게 소식 관리에서 확인해 주세요.');
    };
    const remove = item => {
        if (dialog.current || !matchesStoreTask(scope)) return;
        let started = false;
        dialog.current = confirm({
            title: '가게 소식을 삭제할까요?', rootClassName: 'sentry-block', okText: '삭제',
            content: <><p>{store.name} · {item.title}</p>소식과 사진이 공개 혜택에서 삭제돼요. 삭제한 소식은 복원할 수 없어요.</>,
            okButtonProps: { danger: true }, focusable: { autoFocusButton: 'cancel' }, destroyOnHidden: true,
            onOk: async () => {
                const current = () => dialog.current && matchesStoreTask(scope);
                if (started || !current()) return;
                started = true;
                try {
                    const latest = await storeNewsService.detail(item.id);
                    if (!current()) return;
                    if (!validNews(latest, store.id) || latest.id !== item.id || latest.revision !== item.revision
                        || latest.state !== item.state || latest.title !== item.title || latest.newsType !== item.newsType
                        || latest.benefitState !== item.benefitState || latest.periodStatus !== item.periodStatus) {
                        message.warning('가게 소식이 달라졌어요. 다시 확인해 주세요.');
                        await list.refetch();
                        return;
                    }
                    await storeNewsService.remove(item.id, undefined, item.revision);
                    if (!isCurrentSession(revision)) return;
                    if (current()) {
                        setResult('가게 소식을 삭제했어요.');
                        if (page > 1 && list.data.rows.length === 1) setPage(page - 1);
                    }
                    await invalidateStoreNews(client);
                } catch (error) {
                    if (current()) {
                        if (error?.status === 409) message.warning('가게 소식이 달라졌어요. 다시 확인해 주세요.');
                        else message.error('삭제 결과를 확인하지 못했어요. 목록을 다시 확인해 주세요.');
                        await list.refetch();
                    }
                }
            },
            afterClose: () => { dialog.current = null; },
        });
    };
    const content = () => {
        if (!active) return null;
        if (config.isError) return <Failure query={config} subject="가게 소식 설정" />;
        if (config.isPending) return loading;
        if (!enabled) return <p>가게 소식 작성을 준비하고 있어요.</p>;
        if (managed.isError || list.isError) return <Failure query={managed.isError ? managed : list} subject="가게 소식" />;
        if (managed.isPending || list.isPending) return loading;
        const canWrite = managed.data.includes(store.id);
        return <>
            {holder}
            {canWrite ? <Button size="sm" variant={task.operation === 'create' ? 'primary' : 'secondary'}
                onClick={() => open()}>가게 소식 작성</Button> : <p>지금은 이 가게에 새 소식을 등록할 수 없어요.</p>}
            {result && <p role="status">{result}</p>}
            {!list.data.rows.length ? <p>등록한 소식이 없어요.</p> : <>
                {['edit', 'delete'].includes(task.operation) && <p>소식 메뉴에서 {task.operation === 'edit' ? '수정' : '삭제'}할 글을 확인해 주세요.</p>}
                <ul className="reserve-messenger-ai-reservations">
                    {list.data.rows.map(item => <li key={item.id}>
                        <div className="reserve-messenger-ai-preference-actions">
                            <strong>{item.title}</strong>
                            <FeedItemMenu label="가게 소식 메뉴" actions={[
                                canWrite && item.state !== 'HIDDEN' && { key: 'edit', icon: 'edit', label: '소식 수정', onClick: () => open(item) },
                                { key: 'delete', icon: 'delete', label: '소식 삭제', danger: true, onClick: () => remove(item) },
                            ]} />
                        </div>
                        <span>{storeNewsTypeLabel(item.newsType)} · {newsLabel(item)}</span>
                    </li>)}
                </ul>
            </>}
            <Pagination current={page} onChange={setPage} pageSize={pageSize} total={list.data.total}
                size="small" hideOnSinglePage showSizeChanger={false} />
        </>;
    };
    return <>
        {content()}
        {editor !== undefined && <Suspense fallback={loading}>
            <StoreNewsEditor open={Boolean(editor)} newsId={editor?.id} initialStoreId={store.id} onClose={close} onSaved={saved} />
        </Suspense>}
    </>;
}
News.propTypes = scopeProps;

function StoreReplies({ scope, store }) {
    const { active, task, revision, onEditing } = scope;
    const client = useQueryClient();
    const request = useWorkspaceAction();
    const [open, setOpen] = useState(false);
    const [loaded, setLoaded] = useState(false);
    const [preview, setPreview] = useState();
    const categories = task.operation === 'categories';
    const intro = useChatIntro('store:' + store.id, { enabled: active && preview === true });
    const plan = useMemberPlan(active && !categories);
    // 관리자 체험 권한은 답변 자료에만 적용돼요. 고객 자동 발송과 받은 문의는 사업자 전용이에요.
    const allowed = !plan.isError && plan.data?.business === true && plan.data.pro === true && plan.data.canPreviewStoreFaq === true;
    const key = chatKeys.storeAiKnowledge(revision, store.id);
    const knowledge = useQuery({
        ...options, queryKey: key, enabled: open && allowed,
        queryFn: async ({ signal }) => {
            const data = await chatService.getStoreAiKnowledge(store.id, signal);
            if (!isCurrentSession(revision) || !validKnowledge(data)) {
                throw new Error('Unexpected store knowledge scope');
            }
            return data;
        },
    });
    const edit = () => {
        if (!matchesStoreTask(scope) || !allowed) return;
        setLoaded(true);
        setOpen(true);
        onEditing?.(true);
    };
    const close = () => request(() => { setOpen(false); onEditing?.(false); });
    return <>
        {active && <>
            {categories && <p>받은 문의에서 ‘답변이 필요한 문의’와 ‘AI가 답변한 문의’를 구분해요. 해당 가게의 사업자 계정에서 확인해 주세요.</p>}
            {!categories && <>
                <p>고객 자동 답변과 채팅 첫 안내는 가게의 사업자 계정에서 설정해요.</p>
                <div className="reserve-messenger-ai-preference-actions">
                    <Button variant="ghost-sm-primary" size="sm" onClick={() => { if (matchesStoreTask(scope)) setPreview(true); }}>첫 안내 미리보기</Button>
                    {!plan.isError && !plan.isPending && allowed && <Button size="sm" onClick={edit}>답변 자료 편집</Button>}
                </div>
                {preview !== undefined && <FormModal title="첫 안내 미리보기" open={preview} onClose={() => setPreview(false)}
                    footer={null} rootClassName="sentry-block">
                    {intro.isError ? <Failure query={intro} subject="채팅 첫 안내" /> : intro.isLoading ? loading
                        : <Suspense fallback={loading}>
                            <ChatIntroPreview kind="store" name={store.name} notice={intro.intro.notice}
                                greeting={intro.intro.greeting} items={intro.intro.items} />
                        </Suspense>}
                </FormModal>}
                {plan.isError ? <Failure query={plan} subject="요금제" /> : plan.isPending ? loading
                    : !allowed && <p>현재 계정에는 가게 AI 답변 자료를 편집할 권한이 없어요.</p>}
            </>}
        </>}
        {loaded && <FormModal title={store.name + ' · 답변 자료'} open={open} onClose={close} footer={null} rootClassName="sentry-block">
            {!allowed ? <p>답변 자료 편집 권한을 확인해 주세요.</p>
                : knowledge.isError ? <Failure query={knowledge} subject="답변 자료" />
                    : knowledge.isPending || knowledge.isFetching && !knowledge.isFetchedAfterMount ? loading
                        : !validKnowledge(knowledge.data) ? <p>답변 자료 편집 권한을 다시 확인해 주세요.</p>
                        : <Suspense fallback={loading}>
                            <p>가게에서 공개할 질문과 답변만 입력해 주세요. 내용을 확인하고 저장하기를 누르면 반영돼요.</p>
                            <StoreAiKnowledgeEditor storeId={store.id} knowledge={knowledge.data} onSaved={saved => {
                                if (isCurrentSession(revision) && validKnowledge(saved)) client.setQueryData(key, saved);
                            }} />
                        </Suspense>}
        </FormModal>}
    </>;
}
StoreReplies.propTypes = scopeProps;

export default function AssistantOwnerContent({ kind, memberId, revision, task, onNavigate, editing, onEditing }) {
    const active = currentTask(task);
    const ready = useAuthStore(state => isCurrentSession(revision) && state.isLoggedIn && !state.authRestoring
        && !state.isLoggingOut && state.sessionRevision === revision && state.user?.id === memberId
        && state.user.role === 'ADMIN' && canManageStoreNews(state.user));
    const [selected, setSelected] = useState();
    const scope = { memberId, revision, task, active, onEditing };
    const enabled = ready && active && task.kind === kind && ['news', 'businessChat'].includes(kind);
    const stores = useQuery({
        ...options, enabled, queryKey: [...storeKeys.my(), 'assistant', memberId, revision, kind, task?.expiresAt],
        queryFn: ({ signal }) => assistantOwnedStores(scope, signal),
    });
    if (!ready || task?.kind !== kind || !enabled && !editing) return null;
    if (stores.isError) return active ? <Failure query={stores} subject="내 가게" /> : null;
    if (stores.isPending) return active ? loading : null;
    if (!stores.data.length) return <TextLink to="/store/register" onClick={onNavigate}>사업자 가게 등록하기</TextLink>;
    const store = selected === undefined && stores.data.length === 1 ? stores.data[0] : stores.data.find(row => row.id === selected);
    return <div className="reserve-messenger-ai-booking sentry-block">
        {active && (stores.data.length > 1 || !store ? <FormSelect aria-label="관리할 가게" placeholder="가게를 선택해 주세요"
            options={stores.data.map(row => ({ value: row.id, label: row.label }))} disabled={editing}
            value={store?.id} onChange={setSelected} /> : <strong>{store.label}</strong>)}
        {store && kind === 'news' && <News key={store.publicId} store={store} scope={scope} />}
        {store && kind === 'businessChat' && <StoreReplies key={store.publicId} store={store} scope={scope} />}
        {active && store && (kind === 'news'
            ? <TextLink onClick={onNavigate} to={'/business?tab=news&newsStore=' + store.id}>가게 소식 관리</TextLink>
            : <div className="reserve-messenger-ai-preference-actions">
                <TextLink onClick={onNavigate} to={'/business?tab=chat-intro&chatIntroStore=' + store.id}>채팅 관리</TextLink>
                <TextLink onClick={onNavigate} to={'/business?tab=ai-support&aiSupportStore=' + store.id}>가게 AI 답변</TextLink>
            </div>)}
    </div>;
}
AssistantOwnerContent.propTypes = {
    kind: PropTypes.oneOf(['news', 'businessChat']).isRequired, task: PropTypes.object.isRequired,
    memberId: PropTypes.oneOfType([PropTypes.string, PropTypes.number]).isRequired,
    revision: PropTypes.number.isRequired, onNavigate: PropTypes.func.isRequired,
    editing: PropTypes.bool, onEditing: PropTypes.func,
};
