import { currentSession, isCurrentSession } from '../api/sessionScope';
import { reviewKeys } from './queryKeys';

export const reviewCommentsKey = (storeId, reviewId, alias) =>
    [...reviewKeys.byStore(storeId), 'comments', reviewId, alias ?? null];

export async function updateReviewInteractions(client, storeId, memberId, reviewId, changes) {
    const { epoch } = currentSession();
    const containsReview = page => page?.content?.some(row => row.id === reviewId && row.interactions != null);
    const updatePage = page => containsReview(page) ? {
        ...page, content: page.content.map(row => row.id === reviewId && row.interactions != null
            ? { ...row, interactions: { ...row.interactions, ...changes } } : row),
    } : page;
    const store = { queryKey: reviewKeys.byStore(storeId), predicate: query => query.state.data?.pages?.some(containsReview) };
    const mine = { queryKey: reviewKeys.mine(memberId), predicate: query => containsReview(query.state.data) };
    const matches = [];
    if (storeId != null) matches.push(store);
    if (memberId != null) matches.push(mine);
    await Promise.all(matches.map(filter => client.cancelQueries(filter)));
    if (!isCurrentSession(epoch)) return;
    if (storeId != null) {
        client.setQueriesData(store, current => ({ ...current, pages: current.pages.map(updatePage) }));
    }
    if (memberId != null) client.setQueriesData(mine, updatePage);
}
