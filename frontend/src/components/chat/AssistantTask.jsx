import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import { Link } from 'react-router-dom';
import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { isCurrentSession } from '../../api/sessionScope';
import { currentTask } from '../../utils/assistantTasks';
import { normalizeStorePublicId, storeDetailPath } from '../../utils/storePublicAddress';
import useAuthStore from '../../store/useAuthStore';
import { favoriteKeys } from '../../hooks/queryKeys';
import { invalidateFavoriteData } from '../../hooks/invalidateAfterWrite';
import favoriteService from '../../services/favoriteService';
import storeService from '../../services/storeService';
import Button from '../common/Button';
import AssistantReservationSkeleton from './AssistantReservationSkeleton';
import { WatchApproval } from './AssistantWatch';
import { live, sent, useLocalWatch, watchPreview } from './assistantWatchState';

const Member = lazy(() => import('./AssistantMemberTask'));
const Store = lazy(() => import('./AssistantStoreTask'));
const OwnerContent = lazy(() => import('./AssistantOwnerContent'));
const Business = lazy(() => import('./AssistantBusinessTask'));
const Content = lazy(() => import('./AssistantContentTask'));

const memberKinds = ['joinWaiting', 'cancelWaiting', 'history', 'review', 'payment', 'profile'];
const storeKinds = ['register', 'stores', 'hours', 'closure'];
const businessKinds = ['policy', 'analytics', 'comparison', 'customers',
    'businessBooking', 'businessWaiting'];
const contentKinds = ['feed', 'promotion', 'support'];
const targets = {
    sensitive: ['/my-page', '마이페이지에서 확인'],
};

function sessionMatches(memberId, revision) {
    const auth = useAuthStore.getState();
    return auth.user?.id === memberId && auth.user.role === 'ADMIN' && auth.isLoggedIn && !auth.authRestoring
        && !auth.isLoggingOut && revision === auth.sessionRevision && isCurrentSession(revision);
}

function Vacancy({ task, memberId, revision, review, localAutomation }) {
    const [active, setActive] = useState(false);
    const watch = useLocalWatch(memberId, revision, localAutomation);
    const { snapshot, flow } = watch;
    const editing = snapshot.matches('editing');
    const automatic = localAutomation && (editing || snapshot.matches('consent') || snapshot.matches('ready'));
    useLayoutEffect(() => () => { flow.send({ type: 'BACK' }); }, [flow, task, localAutomation]);
    const starting = useIsMutating({ predicate: mutation => mutation.state.variables?.task === task }) > 0
        || snapshot.matches('starting');
    const running = localAutomation && live(watch.data);
    const { date, from, until, guests } = task.watch;
    const matches = () => currentTask(task) && sessionMatches(memberId, revision);
    const preview = useQuery({
        queryKey: ['assistant', memberId, revision, 'watch', task.storePublicId, task.expiresAt],
        enabled: matches() && !running && !automatic && !sent.has(task), staleTime: 0, retry: false, gcTime: 0,
        refetchInterval: query => active && !query.state.error && query.state.data?.outcome === 'waiting' ? 30000 : false,
        refetchIntervalInBackground: false, refetchOnWindowFocus: active, refetchOnReconnect: false,
        queryFn: ({ signal }) => watchPreview(task, memberId, revision, signal),
    });
    if (starting) return <p role="status">자동 신청을 시작하고 있어요.</p>;
    if (sent.has(task)) {
        if (sent.get(task) === watch.data?.id) return null;
        if (watch.isFetching) return <p role="status">자동 신청 상태를 확인하고 있어요.</p>;
        return <div className="reserve-messenger-ai-booking">
            <p role="alert">이번 자동 신청 결과를 확인할 수 없어요. 다시 신청하기 전에 내 예약을 확인해 주세요.</p>
            <Button size="sm" variant="ghost-sm" onClick={() => void watch.refetch()}>자동 신청 상태 다시 확인</Button>
        </div>;
    }
    if (running) return <p role="status">진행 중인 자동 신청을 먼저 확인해 주세요.</p>;
    if (preview.isError) return <p role="alert">빈자리를 확인할 수 없어 조회를 중지했어요. 예약을 신청하지 않았어요.</p>;
    if (preview.isPending) return <AssistantReservationSkeleton label="빈자리 확인 중" compact />;
    const { outcome, name } = preview.data;
    const found = /^\d\d:\d\d$/.test(outcome);
    return <div className="reserve-messenger-ai-booking">
        <strong>{name}</strong>
        {!automatic && <p>{date} · {from} 이상 {until} 미만 · {guests}명 · 예약금 0원</p>}
        {!automatic && outcome === 'waiting' &&
            <p role="status">{active ? '이 대화가 보이는 동안 30초마다 확인해요. 요청 후 최대 10분간 유지돼요.'
                : '지금은 빈자리가 없어요. 이 대화에서 최대 10분간 확인할 수 있어요.'}</p>}
        {!automatic && (!found && outcome !== 'waiting'
            ? <p role="status">조건을 확인할 수 없어 중지했어요. 예약을 신청하지 않았어요.</p>
            : <div className="reserve-messenger-ai-preference-actions">
                {found ? <Button size="sm" variant="primary" disabled={preview.isFetching}
                    onClick={() => { if (matches()) review(task, outcome); }}>{outcome} 예약 조건 검토</Button>
                    : <Button variant="ghost-sm" size="sm" onClick={() => setActive(!active)}>
                        {active ? '확인 중지' : '빈자리 계속 확인'}</Button>}
                {localAutomation && <Button variant="ghost-sm" size="sm" disabled={watch.isPending || watch.isError || watch.isFetching
                    || preview.isFetching || !snapshot.can({ type: 'REVIEW' })}
                    onClick={() => { if (matches() && flow.send({ type: 'REVIEW' })) setActive(false); }}>자동 신청 설정</Button>}
            </div>)}
        {automatic && localAutomation && (found || outcome === 'waiting') &&
            <WatchApproval task={task} memberId={memberId} revision={revision} store={preview.data}
                flow={flow} editing={editing} ready={snapshot.matches('ready')} refreshing={preview.isFetching || watch.isFetching} />}
    </div>;
}
const taskProps = { task: PropTypes.object.isRequired, memberId: PropTypes.oneOfType([PropTypes.number, PropTypes.string]).isRequired,
    revision: PropTypes.number.isRequired };
Vacancy.propTypes = { ...taskProps, review: PropTypes.func.isRequired, localAutomation: PropTypes.bool };

function Favorites({ task, memberId, revision, onNavigate }) {
    const client = useQueryClient();
    const running = useRef(false);
    const selected = task.kind === 'favoriteAdd';
    const listing = task.kind === 'favorites';
    const valid = () => currentTask(task) && sessionMatches(memberId, revision);
    const read = useQuery({
        queryKey: ['assistant', memberId, revision, task.kind, task.storePublicId, task.expiresAt],
        enabled: valid(), retry: false, gcTime: 0, staleTime: 0, refetchOnWindowFocus: false,
        queryFn: async () => {
            if (!valid()) throw new Error('Session changed');
            if (listing) {
                const items = await favoriteService.getMyFavorites();
                if (!Array.isArray(items)) throw new Error('Invalid favorites');
                return items.filter(item => normalizeStorePublicId(item.storePublicId))
                    .sort((a, b) => (a.storeCategory ?? '').localeCompare(b.storeCategory ?? '', 'ko'));
            }
            const store = await storeService.getStoreById(task.storePublicId);
            if (!valid() || normalizeStorePublicId(store?.publicId) !== task.storePublicId || !Number.isSafeInteger(store?.id)
                || store.id <= 0) throw new Error('Invalid store');
            return store;
        },
    });
    const change = useMutation({
        scope: { id: 'assistant-favorite-' + memberId }, retry: false, networkMode: 'always', gcTime: 0,
        mutationFn: async store => {
            if (!valid() || store.publicId !== read.data?.publicId || store.id !== read.data?.id) throw new Error('Request expired');
            const result = await favoriteService.setSelected(store.id, selected);
            if (!valid() || (result?.isFavorite ?? result?.favorite) !== selected) throw new Error('Result unconfirmed');
            client.setQueryData(favoriteKeys.status(store.id), selected);
            void invalidateFavoriteData(client);
        },
    });
    if (read.isError || change.isError) return <p role="alert">찜 상태를 확인하지 못했어요. 내 찜 목록에서 확인해 주세요.</p>;
    if (read.isPending) return <AssistantReservationSkeleton label="찜 정보 확인 중" compact />;
    if (listing) return <div className="reserve-messenger-ai-booking">
        {!read.data.length && <p>찜한 공개 가게가 없어요.</p>}
        {read.data.slice(0, 5).map(item => <p key={item.storePublicId}><Link className="reserve-text-link" onClick={onNavigate}
            to={storeDetailPath({ publicId: item.storePublicId })}>{item.storeName}</Link> · {item.storeCategory || '기타'}
            {Number.isFinite(item.storeRating) && ' · 평점 ' + item.storeRating.toFixed(1)}</p>)}
        <Link className="reserve-text-link" onClick={onNavigate} to="/profile?tab=favorites">내 찜 전체 보기</Link>
    </div>;
    if (change.isSuccess) return <p role="status">{selected ? '찜한 가게예요.' : '찜에서 뺐어요.'}</p>;
    return <Button size="sm" variant="primary" disabled={read.isFetching || change.isPending}
        onClick={() => {
            if (!valid() || running.current) return;
            running.current = true;
            change.mutate(read.data);
        }}>{read.data.name} {selected ? '찜하기' : '찜 해제'}</Button>;
}
Favorites.propTypes = { ...taskProps, onNavigate: PropTypes.func.isRequired };

export default function AssistantTask({ task, memberId, revision, review, onNavigate, localAutomation = false }) {
    const [expired, setExpired] = useState(false);
    const [editing, setEditing] = useState(false);
    useEffect(() => {
        if (!currentTask(task)) return undefined;
        const timer = window.setTimeout(() => setExpired(true), Math.max(0, task.expiresAt - Date.now()));
        return () => window.clearTimeout(timer);
    }, [task]);
    if (!sessionMatches(memberId, revision) || (!editing && (expired || !currentTask(task)))) {
        return <p role="status">확인 시간이 지났어요. 다시 요청해 주세요.</p>;
    }
    const { kind, storePublicId } = task;
    const shared = { kind, memberId, revision, storePublicId, onNavigate };
    if (kind === 'watch') return <Vacancy {...shared} task={task} review={review} localAutomation={localAutomation} />;
    if (['favoriteAdd', 'favoriteRemove', 'favorites'].includes(kind)) return <Favorites {...shared} task={task} />;
    const Component = ['news', 'businessChat'].includes(kind) ? OwnerContent
        : storeKinds.includes(kind) ? Store : memberKinds.includes(kind) ? Member
        : businessKinds.includes(kind) ? Business : contentKinds.includes(kind) ? Content : null;
    if (Component) return <Suspense fallback={<AssistantReservationSkeleton label="작업 정보 확인 중" compact />}>
        <Component {...shared} task={task} editing={editing} onEditing={setEditing} />
    </Suspense>;
    const target = targets[kind];
    return target ? <Link className="reserve-text-link" to={target[0]} onClick={onNavigate}>{target[1]}</Link> : null;
}
AssistantTask.propTypes = { ...taskProps, review: PropTypes.func.isRequired, onNavigate: PropTypes.func.isRequired, localAutomation: PropTypes.bool };
