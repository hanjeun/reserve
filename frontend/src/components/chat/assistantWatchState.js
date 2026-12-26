import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useSyncExternalStore } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import api from '../../api/axios';
import { getReserve } from '../../api/reservationWatch.gen';
import { currentSession, isCurrentSession } from '../../api/sessionScope';
import { API_ENDPOINTS } from '../../constants';
import reservationService from '../../services/reservationService';
import useAuthStore from '../../store/useAuthStore';
import { currentTask } from '../../utils/assistantTasks';
import { checkVacancy } from '../../utils/assistantVacancy';
import { normalizeStorePublicId } from '../../utils/storePublicAddress';
import { checkedWatch, matchesWatchRequest, watchDeadline } from '../../utils/assistantWatchContract';
import { createWatchFlow, live } from './assistantWatchMachine';

export { live, watchLabels as labels } from './assistantWatchMachine';

const path = '/api/ai/reservation-watch';
const { readReservationWatch } = getReserve();
const key = (member, revision) => ['assistant', member, revision, 'automatic-reservation'];
export const sent = new WeakMap();
const flows = new WeakMap();

export function valid(member, revision) {
    const state = useAuthStore.getState();
    return state.user?.id === member && state.user.role === 'ADMIN' && state.isLoggedIn && !state.authRestoring
        && !state.isLoggingOut && state.sessionRevision === revision && isCurrentSession(revision);
}

export async function watchPreview(task, member, revision, signal, criteria = task.watch) {
    const active = () => !signal.aborted && valid(member, revision) && currentTask(task)
        && criteria.date === task.watch.date && Date.now() < watchDeadline(task, criteria);
    if (!active()) throw new Error('Inactive watch');
    const store = await api.get(API_ENDPOINTS.STORE.DETAIL(task.storePublicId), { signal, _sessionEpoch: revision });
    if (!active() || normalizeStorePublicId(store?.publicId) !== task.storePublicId
        || !Number.isSafeInteger(store?.id) || store.id <= 0 || !store.name?.trim()) throw new Error('Invalid store');
    // 조건 계산만 별도로 하고, 권한과 중복 신청은 발급된 원본 요청으로 검사해요.
    const input = { watch: criteria, storePublicId: task.storePublicId, expiresAt: watchDeadline(task, criteria) };
    if (checkVacancy(input, store, [], Date.now()) !== 'waiting') return { name: store.name, outcome: 'blocked' };
    const slots = await reservationService.getAvailability(store.id, criteria.date, signal);
    if (!active()) throw new Error('Inactive watch');
    return { name: store.name, storeId: store.id, outcome: checkVacancy(input, store, slots, Date.now()) };
}

function flowFor(client, member, revision) {
    const current = flows.get(client);
    if (current?.member === member && current.revision === revision) return current.flow;
    const flow = createWatchFlow();
    flows.set(client, { flow, member, revision });
    return flow;
}

export function useLocalWatch(member, revision, enabled, poll = false) {
    const client = useQueryClient();
    const flow = useMemo(() => flowFor(client, member, revision), [client, member, revision]);
    const snapshot = useSyncExternalStore(flow.subscribe, flow.snapshot);
    useLayoutEffect(() => {
        if (!enabled || !valid(member, revision)) return;
        flow.start();
        const { signal } = currentSession();
        const end = () => flow.send({ type: 'LOGOUT' });
        signal.addEventListener('abort', end, { once: true });
        return () => signal.removeEventListener('abort', end);
    }, [enabled, flow, member, revision]);
    const query = useQuery({
        queryKey: key(member, revision), enabled: enabled && valid(member, revision), retry: false, gcTime: 0,
        staleTime: 1000, refetchOnMount: 'always', refetchOnWindowFocus: true,
        refetchInterval: query => poll && live(query.state.data) ? 4000 : false,
        queryFn: async ({ signal }) => {
            if (!valid(member, revision)) throw new Error('Session changed');
            const raw = await readReservationWatch({ signal, _sessionEpoch: revision });
            if (!valid(member, revision) || signal.aborted) throw new Error('Session changed');
            return checkedWatch(raw);
        },
    });
    useLayoutEffect(() => {
        if (!enabled || query.isFetching || !valid(member, revision)) return;
        if (query.isError) flow.send({ type: 'READ_FAILED' });
        else if (query.data) flow.send({ type: 'READ', view: query.data });
    }, [enabled, flow, member, revision, query.isFetching, query.isError, query.data, query.dataUpdatedAt]);
    // 뒤로 가기 캐시에서 복원되면 화면을 떠나기 전의 동의를 재사용하지 않아요.
    const resume = useEffectEvent(() => {
        if (!valid(member, revision) || snapshot.matches('starting') || snapshot.matches('stopping')) return;
        flow.send({ type: 'BACK' });
        if (!query.isFetching) void query.refetch({ cancelRefetch: false });
    });
    useEffect(() => {
        if (!enabled || !poll) return;
        const restore = event => { if (event.persisted) resume(); };
        window.addEventListener('pageshow', restore);
        return () => window.removeEventListener('pageshow', restore);
    }, [enabled, poll]);
    return { ...query, flow, snapshot };
}

export function useWatchAction(member, revision, flow) {
    const client = useQueryClient();
    const queryKey = key(member, revision);
    const action = useMutation({
        mutationKey: queryKey, retry: false, networkMode: 'always', gcTime: 0,
        mutationFn: async ({ id, body, task }) => {
            await client.cancelQueries({ queryKey });
            if (!valid(member, revision) || flow.snapshot().context.id !== id
                || (task && (!currentTask(task) || !matchesWatchRequest(task, member, id, body)))) throw new Error('Expired request');
            const config = { _sessionEpoch: revision };
            const data = body ? await api.post(path, body, config) : await api.delete(path + '/' + id, config);
            if (!valid(member, revision)) throw new Error('Session changed');
            return checkedWatch(data, id, body);
        },
        onSuccess: data => {
            if (valid(member, revision) && flow.send({ type: 'RECEIPT', view: data })) client.setQueryData(queryKey, data);
        },
        onError: () => flow.send({ type: 'UNCERTAIN' }),
        onSettled: () => {
            if (valid(member, revision)) void client.invalidateQueries({ queryKey });
        },
    });
    const submit = ({ id, task, body }) => {
        if (!valid(member, revision) || client.isMutating({ mutationKey: queryKey })) return;
        if (task) {
            if (sent.has(task) || !currentTask(task) || !matchesWatchRequest(task, member, id, body)
                || !flow.send({ type: 'APPROVE', id })) return;
            sent.set(task, id);
        } else if (body || !flow.send({ type: 'STOP', id })) return;
        action.mutate({ id, task, body });
    };
    return { ...action, submit };
}
