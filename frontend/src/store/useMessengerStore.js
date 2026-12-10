import { create } from 'zustand';
import useAuthStore from './useAuthStore';
import { messengerSelectionKey, messengerSearchResultKey } from '../utils/messengerSelection';

const memberSupport = () => ({ kind: 'support' });
export const messengerIdentityOf = ({ user, sessionRevision }) => user
    ? `${user.id ?? user.email}:${user.role}:${sessionRevision}`
    : `anonymous:${sessionRevision}`;
const MAX_DRAFTS = 20;
const MAX_DRAFT_LENGTH = 2000;

/**
 * MessengerShell의 화면 상태와 세션 메모리 초안. DB·localStorage에는 입력을 저장하지 않는다.
 * 대화별 초안은 최대 20개/2000자이며 새로고침·로그아웃·재로그인 때 초기화한다.
 */
const useMessengerStore = create((set, get) => ({
    open: false,
    storeOpenRevision: 0,
    view: 'home',
    activeThread: false,
    selection: memberSupport(),
    storeSearch: null,
    sessionIdentity: messengerIdentityOf(useAuthStore.getState()),
    drafts: {},
    mutedRoomIds: new Set(),

    syncIdentity: (identity) => {
        if (get().sessionIdentity === identity) return;
        set({ open: false, storeOpenRevision: 0, view: 'home', activeThread: false, selection: memberSupport(), storeSearch: null, drafts: {}, mutedRoomIds: new Set(), sessionIdentity: identity });
    },
    toggleRoomMute: (roomId, identity = get().sessionIdentity) => {
        if (identity !== get().sessionIdentity || !Number.isSafeInteger(roomId) || roomId <= 0) return;
        const mutedRoomIds = new Set(get().mutedRoomIds);
        if (!mutedRoomIds.delete(roomId)) mutedRoomIds.add(roomId);
        set({ mutedRoomIds });
    },
    openSupport: () => set({ open: true, view: 'conversations', activeThread: true, selection: memberSupport(), storeSearch: null }),
    openStore: (storeId) => set((state) => ({
        open: true,
        storeOpenRevision: state.open ? state.storeOpenRevision + 1 : state.storeOpenRevision,
        view: 'conversations',
        activeThread: true,
        selection: { kind: 'store', storeId: Number(storeId) },
        storeSearch: null,
    })),
    openOwnerRoom: (roomId) => set({
        open: true,
        view: 'conversations',
        activeThread: true,
        selection: { kind: 'owner', roomId: Number(roomId) },
        storeSearch: null,
    }),
    select: (selection, { fromStoreSearch = false } = {}) => set(state => ({
        selection, view: 'conversations', activeThread: true,
        storeSearch: fromStoreSearch && state.storeSearch
            ? { ...state.storeSearch, visible: false, selectedStoreId: selection.storeId ?? null,
                selectedThreadKey: messengerSelectionKey(selection), selectedResultKey: messengerSearchResultKey(selection) } : null,
    })),
    openStoreSearch: () => set(state => ({
        view: 'conversations', activeThread: false,
        storeSearch: { visible: true, origin: state.view === 'home' ? 'home' : 'conversations',
            keyword: '', category: 'all', page: 0, scrollTop: 0, selectedStoreId: null, selectedResultKey: null, selectedThreadKey: null },
    })),
    updateStoreSearch: (patch, identity = get().sessionIdentity) => {
        if (identity !== get().sessionIdentity || !get().storeSearch) return;
        set(state => ({ storeSearch: { ...state.storeSearch, ...patch } }));
    },
    returnToStoreSearch: () => set(state => state.storeSearch
        ? { view: 'conversations', activeThread: false, storeSearch: { ...state.storeSearch, visible: true } } : {}),
    closeStoreSearch: () => set(state => ({
        view: state.storeSearch?.origin === 'home' ? 'home' : 'conversations', activeThread: false, storeSearch: null,
    })),
    showHome: () => set({ view: 'home', activeThread: false, storeSearch: null }),
    showConversations: () => set({ view: 'conversations', activeThread: false, storeSearch: null }),
    showSettings: () => set({ view: 'settings', activeThread: false, storeSearch: null }),
    setDraft: (key, text, identity = get().sessionIdentity) => {
        if (identity !== get().sessionIdentity) return;
        const value = String(text ?? '').slice(0, MAX_DRAFT_LENGTH);
        set((state) => {
            const drafts = { ...state.drafts };
            delete drafts[key];
            if (value) drafts[key] = value;
            const keys = Object.keys(drafts);
            keys.slice(0, Math.max(0, keys.length - MAX_DRAFTS)).forEach(old => delete drafts[old]);
            return { drafts };
        });
    },
    openPanel: () => set({ open: true, view: 'home', activeThread: false, storeSearch: null }),
    closePanel: () => set({ open: false }),
    togglePanel: () => set((state) => state.open
        ? { open: false }
        : { open: true, view: 'home', activeThread: false, storeSearch: null }),
}));

// Shell이 없는 순간에도 계정 전환과 같은 계정 재로그인의 초안을 즉시 폐기한다.
useAuthStore.subscribe((state, previous) => {
    if (messengerIdentityOf(state) !== messengerIdentityOf(previous)) {
        useMessengerStore.getState().syncIdentity(messengerIdentityOf(state));
    }
});

export default useMessengerStore;
