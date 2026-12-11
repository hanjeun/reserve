import { isCurrentSession } from '../../api/sessionScope';
import { reviewKeys } from '../../hooks/queryKeys';

export async function updateStoreReviewPages(client, storeId, epoch, update) {
    if (!isCurrentSession(epoch)) return false;
    if (storeId == null) return true;
    const pages = { queryKey: reviewKeys.byStore(storeId), predicate: query => Array.isArray(query.state.data?.pages) };
    await client.cancelQueries(pages);
    if (!isCurrentSession(epoch)) return false;
    for (const [key, current] of client.getQueriesData(pages)) {
        const offset = key[3] === 'page' ? key[4] - 1 : 0;
        client.setQueryData(key, {
            ...current, pages: current.pages.map((page, index) => ({ ...page, content: update(page.content, index + offset) })),
        });
    }
    return true;
}

export async function updateOwnerReviewPages(client, storeId, memberId, epoch, id, saved) {
    const replace = rows => saved ? rows.map(row => row.id === id ? saved : row) : rows.filter(row => row.id !== id);
    const unavailable = saved && (saved.moderationHidden || saved.storePublicId === null);
    const publish = unavailable ? rows => rows.filter(row => row.id !== id) : replace;
    if (!await updateStoreReviewPages(client, storeId, epoch, publish) || memberId == null) return false;
    if ((!saved || unavailable) && storeId != null)
        void client.invalidateQueries({ queryKey: reviewKeys.storePages(storeId), refetchType: 'none' });
    const mine = { queryKey: reviewKeys.mine(memberId), predicate: query => query.state.data?.content?.some(row => row.id === id) };
    await client.cancelQueries(mine);
    if (!isCurrentSession(epoch)) return false;
    client.setQueriesData(mine, page => {
        const next = { ...page, content: replace(page.content) };
        if (!saved && Number.isSafeInteger(page.page?.totalElements)) {
            next.page = { ...page.page, totalElements: Math.max(0, page.page.totalElements - 1) };
        } else if (!saved && Number.isSafeInteger(page.totalElements)) {
            next.totalElements = Math.max(0, page.totalElements - 1);
        }
        return next;
    });
    return true;
}
