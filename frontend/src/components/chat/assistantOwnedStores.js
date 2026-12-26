import { isCurrentSession } from '../../api/sessionScope';
import storeService from '../../services/storeService';
import useAuthStore from '../../store/useAuthStore';
import { currentTask } from '../../utils/assistantTasks';
import { businessStore } from './assistantBusinessRead';

export const matchesStoreTask = ({ task, memberId, revision }, state = useAuthStore.getState()) =>
    currentTask(task) && isCurrentSession(revision) && state.sessionRevision === revision
    && state.isLoggedIn && !state.isLoggingOut && !state.authRestoring
    && state.user?.id === memberId && state.user.role === 'ADMIN';

export async function assistantOwnedStores(scope, signal) {
    if (!matchesStoreTask(scope)) throw new Error('Store task expired');
    const rows = await storeService.getMyStores();
    if (signal.aborted || !matchesStoreTask(scope) || !Array.isArray(rows)) throw new Error('Store query unavailable');
    const owned = rows.filter(row => row?.personalRegistration !== true);
    const ids = new Set();
    const names = new Map();
    owned.forEach(row => names.set(row?.name, 1 + (names.get(row?.name) ?? 0)));
    return owned.map(row => {
        const store = businessStore(row, scope.memberId);
        if (!store || ids.has(store.id)) throw new Error('Invalid store selection');
        ids.add(store.id);
        return { ...store, label: names.get(store.name) === 1 ? store.name
            : store.name + ' · ' + (row.address || '가게 번호 ' + store.id) };
    });
}
