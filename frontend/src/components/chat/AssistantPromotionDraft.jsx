import { lazy, Suspense, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import PropTypes from 'prop-types';
import { currentSession } from '../../api/sessionScope';
import { invalidateStoreNews, storeNewsKeys, useStoreNewsConfig } from '../../hooks/storeNewsQueries';
import useMessage from '../../hooks/useMessage';
import storeNewsService from '../../services/storeNewsService';
import useAuthStore from '../../store/useAuthStore';
import { benefitReviewLabel, storeNewsManagementPath, toKstInput } from '../../utils/storeNews';
import Bone from '../common/Bone';
import Button from '../common/Button';
import DataState from '../common/DataState';
import FormInput from '../common/FormInput';
import FormModal, { FormField } from '../common/FormModal';
import FormSelect from '../common/FormSelect';
import FormTextArea from '../common/FormTextArea';
import SegmentedControl from '../common/SegmentedControl';
import TextLink from '../common/TextLink';
import useMemberConfirmation from './useMemberConfirmation';

const StoreNewsEditor = lazy(() => import('../store-news/StoreNewsEditor'));
const types = [{ label: '홍보', value: 'NEWS' }, { label: '이벤트', value: 'EVENT' }];

async function choices(signal) {
    const stores = await storeNewsService.stores(signal);
    return (Array.isArray(stores) ? stores : stores.content)
        .filter(item => Number.isSafeInteger(item.id) && item.id > 0 && item.name?.trim())
        .map(({ id, name, address, reservationEnabled, waitingEnabled }) => ({ id, name, address, reservationEnabled, waitingEnabled }));
}

function compose(store, newsType, fact) {
    const kind = newsType === 'EVENT' ? '이벤트' : '새 소식';
    const visit = store.reservationEnabled ? '가게 페이지에서 예약 가능한 시간을 확인해 보세요.'
        : store.waitingEnabled ? '방문 전에 가게 페이지에서 웨이팅 현황을 확인해 주세요.' : '';
    const title = `${store.name} ${kind} 안내`;
    const greeting = newsType === 'EVENT' ? `${store.name}에서 이벤트를 열어요.` : `${store.name}에서 새 소식을 전해요.`;
    const content = [greeting, fact.trim(), visit].filter(Boolean).join('\n\n');
    return { store, newsType, title, content, clientRequestId: crypto.randomUUID() };
}

export default function AssistantPromotionDraft({ scope, initialType, onNavigate }) {
    const { memberId, revision, current } = scope;
    const { ask, signal } = useMemberConfirmation(scope);
    const user = useAuthStore(state => state.user);
    const client = useQueryClient();
    const { message } = useMessage();
    const config = useStoreNewsConfig(true);
    const stores = useQuery({ queryKey: [...storeNewsKeys.stores(), memberId, revision],
        queryFn: ({ signal }) => choices(signal), enabled: config.data?.enabled === true && !config.isError, retry: false, gcTime: 0 });
    const [storeId, setStoreId] = useState();
    const [newsType, setNewsType] = useState(initialType === 'EVENT' ? 'EVENT' : 'NEWS');
    const [fact, setFact] = useState('');
    const [draft, setDraft] = useState();
    const [review, setReview] = useState(false);
    const [saved, setSaved] = useState();
    const [editor, setEditor] = useState();
    const busy = useRef(false);
    const [saving, setSaving] = useState(false);
    const selected = stores.data?.find(item => item.id === storeId);
    const valid = draft?.title.trim() && draft.title.length <= 200 && draft.content.trim() && draft.content.length <= 2000;
    const prepare = () => {
        if (!current() || !selected || !fact.trim() || busy.current) return;
        setDraft(compose(selected, newsType, fact));
        setReview(true);
    };
    const save = async () => {
        if (!current() || busy.current || !valid || !review) return;
        busy.current = true;
        setSaving(true);
        try {
            const fresh = (await choices(currentSession().signal)).find(item => item.id === draft.store.id);
            if (!current()) return;
            if (!fresh || fresh.name !== draft.store.name || fresh.address !== draft.store.address
                || fresh.reservationEnabled !== draft.store.reservationEnabled || fresh.waitingEnabled !== draft.store.waitingEnabled) {
                message.warning('가게 정보가 바뀌어 임시저장을 멈췄어요.');
                setReview(false);
                setStoreId(undefined);
                await stores.refetch();
                return;
            }
            const request = {
                storeId: fresh.id, newsType: draft.newsType, title: draft.title.trim(), content: draft.content.trim(),
                startsAt: null, endsAt: null, conditions: '', mediaIds: [], feedEnabled: false, draft: true,
                benefitRequested: true, clientRequestId: draft.clientRequestId,
                ...(config.data.benefitDesignEnabled ? { design: 'STANDARD' } : {}),
            };
            const result = await storeNewsService.create(request);
            if (!current()) return;
            if (!Number.isSafeInteger(result?.id) || result.id <= 0 || result.storeId !== fresh.id || result.state !== 'DRAFT'
                || result.newsType !== request.newsType || result.title !== request.title || result.content !== request.content) {
                message.warning('저장 결과가 초안과 달라요. 임시보관함에서 확인해주세요.');
                return;
            }
            setReview(false);
            setSaved({ id: result.id, title: result.title, state: result.state });
            setFact('');
            message.success('가게 소식을 임시저장했어요.');
            await invalidateStoreNews(client, { metadata: false });
        } catch {
            if (current()) message.error('임시저장 결과를 확인하지 못했어요. 다시 확인해주세요.');
        } finally {
            busy.current = false;
            if (current()) setSaving(false);
        }
    };
    if (config.isError || stores.isError) {
        const failed = config.isError ? config : stores;
        return <DataState compact state="error" title="가게 정보를 불러오지 못했어요." error={failed.error}
            onRetry={failed.refetch} retrying={failed.isFetching} />;
    }
    if (config.isPending) return <Bone pageLoading={false} />;
    if (config.data?.enabled !== true) return <p>가게 소식 작성을 준비하고 있어요.</p>;
    if (stores.isPending) return <Bone pageLoading={false} />;
    if (!stores.data.length) return <p>소식을 올릴 수 있는 내 가게가 없어요.</p>;
    const close = () => setEditor(null);
    const guard = {
        current,
        async approve({ request, images, news, stores: owned }) {
            if (!current()) return false;
            const store = owned.find(item => item.id === request.storeId);
            if (!store || news?.id !== editor || news.state !== 'DRAFT' || !Number.isSafeInteger(news.revision)) {
                message.warning('임시저장한 소식과 가게를 다시 확인해 주세요.');
                return false;
            }
            if (!request.draft) {
                const approved = await ask({
                    title: '가게 소식을 게시하고 혜택을 신청할까요?', okText: '게시하고 신청',
                    content: <div className="sentry-block">
                        <p>{store.name} · 사진 {images.length}장</p>
                        <p>{request.title}</p><p>{request.content}</p>
                        {request.startsAt && request.endsAt && <p>{toKstInput(request.startsAt).replace('T', ' ')} ~ {toKstInput(request.endsAt).replace('T', ' ')}</p>}
                        {request.conditions && <p>{request.conditions}</p>}
                        <p>혜택 탭에는 관리자 승인 후 표시돼요.</p>
                    </div>,
                });
                if (!approved || !current()) return false;
            }
            const [fresh, latest] = await Promise.all([
                choices(signal()).catch(() => []), storeNewsService.detail(news.id, signal()).catch(() => null),
            ]);
            if (!current()) return false;
            if (!fresh.some(item => item.id === store.id && item.name === store.name && item.address === store.address)
                || latest?.id !== news.id || latest.state !== 'DRAFT' || latest.storeId !== news.storeId || latest.revision !== news.revision) {
                message.warning('가게나 소식이 바뀌었어요. 최신 내용을 확인해 주세요.');
                return false;
            }
            return true;
        },
    };
    return <>
        <FormField label="소식을 올릴 가게">
            <FormSelect value={storeId} placeholder="가게 선택" disabled={saving} onChange={id => { setStoreId(id); setFact(''); }}
                options={stores.data.map(item => ({ value: item.id, label: [item.name, item.address].filter(Boolean).join(' · ') }))} />
        </FormField>
        <SegmentedControl aria-label="문구 종류" options={types} value={newsType} onChange={setNewsType} disabled={saving} />
        <FormField label="알릴 내용"><FormTextArea rows={3} maxLength={1500} value={fact}
            disabled={!selected || saving} onChange={event => setFact(event.target.value)} /></FormField>
        <div className="reserve-messenger-ai-preference-actions">
            <Button size="sm" onClick={prepare} disabled={!selected || !fact.trim() || saving}>초안 만들기</Button>
            <TextLink to={storeNewsManagementPath(user)} onClick={onNavigate}>가게 소식 관리</TextLink>
        </div>
        {draft && <FormModal open={review} title="가게 소식 초안" rootClassName="sentry-block"
            onClose={() => { if (!busy.current) setReview(false); }} onSubmit={save} submitText="임시저장"
            submitting={saving} submitDisabled={!valid}>
            <p>{draft.store.name} · 임시저장한 글은 공개되지 않아요. 가게 소식 작성 화면에서 사진과 내용을 확인한 뒤 신청해주세요.</p>
            <FormField label="제목"><FormInput maxLength={200} value={draft.title} disabled={saving}
                onChange={event => setDraft({ ...draft, title: event.target.value })} /></FormField>
            <FormField label="본문"><FormTextArea rows={6} maxLength={2000} showCount value={draft.content} disabled={saving}
                onChange={event => setDraft({ ...draft, content: event.target.value })} /></FormField>
        </FormModal>}
        {saved?.state === 'DRAFT' && <>
            <p>{saved.title} · 임시저장</p>
            <Button variant="ghost-sm-primary" size="sm" onClick={() => { if (current()) setEditor(saved.id); }}>작성 이어가기</Button>
        </>}
        {saved?.state === 'PUBLISHED' && <p role="status">{saved.title} · {benefitReviewLabel(saved.benefitState)}</p>}
        {editor !== undefined && <Suspense fallback={<Bone pageLoading={false} />}>
            <StoreNewsEditor open={Boolean(editor)} newsId={editor} onClose={close} guard={guard} onSaved={item => {
                if (!current()) return;
                if (item?.id !== editor || !['DRAFT', 'PUBLISHED'].includes(item.state)) {
                    message.warning('저장 결과를 가게 소식 관리에서 확인해 주세요.');
                    return;
                }
                close();
                setSaved({ id: item.id, title: item.title, state: item.state, benefitState: item.benefitState });
            }} />
        </Suspense>}
    </>;
}
AssistantPromotionDraft.propTypes = { scope: PropTypes.object.isRequired, initialType: PropTypes.string, onNavigate: PropTypes.func };
