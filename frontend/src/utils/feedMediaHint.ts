import { feedMediaUrl } from './feed';
import { normalizePublicId } from './publicAddress';
import type { QueryClient, QueryState } from '@tanstack/react-query';
import type { FeedImage, Post } from '../services/feedService';

type PostPreview = Partial<Pick<Post, 'publicId' | 'id' | 'images' | 'state'>>;
type FeedData = PostPreview & { content?: PostPreview[] };
type Hint = { updatedAt: number; images: Pick<FeedImage, 'width' | 'height'>[] };

/* 사진 크기만 재사용하며 목록 응답을 상세 쿼리의 초기 데이터로 사용하지 않는다. */
export function readFeedMediaHint(client: QueryClient | null | undefined, postId: string | number) {
    const publicId = normalizePublicId(postId);
    const id = Number(postId);
    if (!publicId && (!Number.isSafeInteger(id) || id <= 0)) return undefined;
    const matches = (value: PostPreview) => publicId ? normalizePublicId(value?.publicId) === publicId : Number(value?.id) === id;
    const queries = client?.getQueryCache?.().findAll({ queryKey: ['feed'] }) || [];
    let latest: Hint | undefined;
    for (const query of queries) {
        const key = query.queryKey;
        const state = query.state as QueryState<FeedData>;
        if (state.error || !state.data) continue;
        const detail = key[1] === 'post' && (matches(state.data) || !publicId && Number(key[2]) === id);
        const list = key[1] === 'posts' || key[1] === 'me' && key[2] === 'posts'
            || key[1] === 'author' && key[3] === 'posts';
        const post = detail ? state.data : list ? state.data.content?.find(matches) : null;
        if (!post || !Array.isArray(post.images) || latest && latest.updatedAt >= state.dataUpdatedAt) continue;
        latest = { updatedAt: state.dataUpdatedAt, images: post.state === 'DELETED' ? [] : post.images
            .filter(image => typeof image.url === 'string' && feedMediaUrl(image.url))
            .map(image => ({ width: image.width, height: image.height })) };
    }
    return latest?.images;
}
