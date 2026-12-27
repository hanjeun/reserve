export function keepListForSort<T extends { content?: readonly unknown[] }, Sort extends string | undefined, Page extends number | undefined>(
    data: T | undefined, previousSort: Sort, nextSort: string | undefined, previousPage: Page,
) {
    if (previousSort === nextSort || !Array.isArray(data?.content) || !data.content.length) return undefined;
    return { ...data, previousOrder: { sort: previousSort, page: previousPage } };
}
