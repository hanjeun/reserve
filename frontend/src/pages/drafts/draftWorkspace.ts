import { FileTextOutlined, FolderOutlined, MailOutlined, NotificationOutlined, ShopOutlined } from '../../components/common/icons';
import { VIEW_MODES } from '../../utils/viewMode';

export const DRAFTS_TITLE = '임시보관함';
export type DraftTab = 'all' | 'posts' | 'stores' | 'news' | 'mail';
export type DraftView = 'list' | 'cards';
type DraftItem = { key: DraftTab; label: string; heading?: string; icon: typeof FolderOutlined };
type DraftGroup = { key: string; label: string; items: DraftItem[] };

const groups: DraftGroup[] = [
    { key: 'overview', label: '보관함', items: [
        { key: 'all', label: '전체', heading: DRAFTS_TITLE, icon: FolderOutlined },
    ] },
    { key: 'member', label: '사용자', items: [
        { key: 'posts', label: '피드 게시글', icon: FileTextOutlined },
    ] },
    { key: 'owner', label: '사업자', items: [
        { key: 'stores', label: '가게 등록·수정', icon: ShopOutlined },
        { key: 'news', label: '가게 소식·혜택', icon: NotificationOutlined },
    ] },
    { key: 'admin', label: '관리자', items: [
        { key: 'mail', label: '메일 초안', icon: MailOutlined },
    ] },
];

const spaceDraft: DraftItem = { key: 'stores', label: '공간 등록·수정', icon: ShopOutlined };

export function draftWorkspace(tab: string | null, canManageStores: boolean, canManageMail: boolean, personal = false) {
    const visibleGroups = groups
        .filter(group => (group.key !== 'owner' || canManageStores) && (group.key !== 'admin' || canManageMail))
        .map(group => personal && group.key === 'member' ? { ...group, items: [...group.items, spaceDraft] } : group);
    const items = visibleGroups.flatMap(group => group.items);
    const activeKey = items.find(item => item.key === tab)?.key ?? 'all';
    return { groups: visibleGroups, items, activeKey };
}

const isDraftView = (view: string): view is DraftView => VIEW_MODES.has(view);
export const draftView = (view: string | null): DraftView => view && isDraftView(view) ? view : 'list';

export function draftPath(tab: DraftTab, page = 1, view: DraftView = 'list') {
    const params = new URLSearchParams();
    if (tab !== 'all') params.set('tab', tab);
    if (tab !== 'all' && page > 1) params.set('page', String(page));
    params.set('view', draftView(view));
    return `/drafts?${params}`;
}
