import { resolveBusinessTab } from '../../constants/workspaces';
import { normalizeQuerySelections } from '../../utils/querySelection';

export const BUSINESS_TAB_QUERY_KEYS = Object.freeze({
    reservations: Object.freeze([
        'view',
        'reservationStatus',
        'reservationSort',
        'reservationStore',
        'reservationPage',
    ]),
    ads: Object.freeze([
        'advertisementSearch',
        'advertisementStore',
        'advertisementPage',
    ]),
    analytics: Object.freeze([
        'statisticsStore',
        'statisticsRange',
    ]),
    settlements: Object.freeze(['settlementStore', 'settlementMonth', 'settlementPage']),
    customers: Object.freeze(['customerStore', 'customerPage']),
    'no-show': Object.freeze(['noShowStore', 'noShowStatus', 'noShowPage', 'noShowView', 'noShowSort', 'noShowSection',
        'noShowMemberStore', 'noShowMemberFilter', 'noShowMemberSort', 'noShowMemberPage']),
    'qr-checkin': Object.freeze([]),
    'chat-intro': Object.freeze(['chatIntroStore']),
    'ai-support': Object.freeze(['aiSupportStore']),
    waiting: Object.freeze(['waitingStore', 'waitingStatus', 'view']),
    news: Object.freeze(['newsStore', 'newsState', 'newsPage', 'view']),
});

const ALL_SCOPED_KEYS = Object.freeze([...new Set(Object.values(BUSINESS_TAB_QUERY_KEYS).flat())]);

/** 활성 탭에 속하지 않는 사업자 패널 전용 URL 상태만 제거한다. */
export const businessTabSearch = (search: string | URLSearchParams, tab: string | null, remembered?: string | URLSearchParams | null) => {
    const params = new URLSearchParams(search);
    ['reservationSearch', 'noShowSearch', 'noShowMemberSearch', 'waitingSearch'].forEach(key => params.delete(key));
    const normalized = resolveBusinessTab(tab);
    if (normalized !== 'reservations') params.delete('notification');
    const requestedReturn = params.get('qrReturn') || params.get('tab');
    const previous = resolveBusinessTab(requestedReturn);
    const returnTab = previous === 'qr-checkin' ? 'reservations' : previous;
    const owner = normalized === 'qr-checkin' ? returnTab : normalized;
    const activeKeys = new Set(BUSINESS_TAB_QUERY_KEYS[owner as keyof typeof BUSINESS_TAB_QUERY_KEYS]);
    const current = resolveBusinessTab(params.get('tab'));
    const currentOwner = current === 'qr-checkin' ? returnTab : current;
    const changed = params.has('tab') && currentOwner !== owner;
    ALL_SCOPED_KEYS.forEach((key) => {
        if (changed || !activeKeys.has(key)) params.delete(key);
    });
    if (changed && remembered != null) {
        const saved = new URLSearchParams(remembered);
        activeKeys.forEach(key => { if (saved.has(key)) params.set(key, saved.get(key)!); });
    }
    params.set('tab', normalized);
    if (normalized === 'qr-checkin') params.set('qrReturn', returnTab);
    else params.delete('qrReturn');
    return normalizeQuerySelections(params, activeKeys).toString();
};

export default businessTabSearch;
