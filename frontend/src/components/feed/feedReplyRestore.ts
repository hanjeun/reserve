import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type RefObject } from 'react';
import { useQueryClient, type InfiniteData, type QueryClient, type UseInfiniteQueryResult } from '@tanstack/react-query';
import { useLocation, useNavigationType } from 'react-router-dom';
import type { Page } from '../../services';
import type { Comment } from '../../services/feedInteractionService';

type Reply = Pick<Comment, 'id' | 'parentId'>;
type Visit = {
    entry: string; rootPages: number; branches: Map<number, number>; submitted: Reply | null;
    anchor: number; top: number; scrollY: number;
};

// 같은 탭·계정의 프로필 왕복에만 사용하고 댓글 본문은 기존 조회 정책을 따른다.
const departures = new WeakMap<QueryClient, Map<string, Visit>>();

export function useReplyVisit(postId: number, user: { id: number; role?: string } | null, revision: number) {
    const client = useQueryClient();
    const location = useLocation();
    const navigation = useNavigationType();
    const entry = JSON.stringify([location.key, postId, user?.id, user?.role, revision]);
    const [saved, setSaved] = useState(() => navigation === 'POP' ? departures.get(client)?.get(entry) : undefined);
    const restored = saved?.entry === entry ? saved : undefined;
    if (saved && !restored) setSaved(undefined);
    // 프로필 로딩 중 복귀하면 Suspense가 기존 댓글을 다시 보여주므로 레이아웃이 붙을 때 읽어요.
    const readPosition = useCallback(() => {
        const visits = departures.get(client);
        const visit = navigation === 'POP' ? visits?.get(entry) : undefined;
        if (!visit) return;
        return { visit, finish: () => {
            if (visits?.get(entry) === visit) visits.delete(entry);
        } };
    }, [client, entry, navigation]);

    const open = useRef(new Map<number, number>());
    const track = useCallback((id: number, pages: number) => {
        open.current.set(id, pages);
        return () => { open.current.delete(id); };
    }, []);
    const remember = (event: MouseEvent<HTMLAnchorElement>, anchor: number, rootPages: number, submitted: Reply | null) => {
        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
        const visits = departures.get(client) ?? new Map<string, Visit>();
        visits.delete(entry);
        if (visits.size >= 32) visits.delete(visits.keys().next().value!);
        visits.set(entry, { entry, rootPages, branches: new Map(open.current), submitted, anchor,
            top: event.currentTarget.getBoundingClientRect().top, scrollY: window.scrollY });
        departures.set(client, visits);
    };
    return { restored, track, remember, readPosition };
}

// 공용 캐시가 더 길면 해당 이력에서 본 곳까지만, 비었다면 그 범위까지만 다시 읽는다.
export function useCommentPages(query: UseInfiniteQueryResult<InfiniteData<Page<Comment>>>, enabled: boolean, savedPages = 1) {
    const { data, isError, isFetching, hasNextPage, fetchNextPage } = query;
    const [limit, setLimit] = useState(savedPages);
    const available = data?.pages.length ?? 0;
    const shown = Math.min(available, limit);
    const restoring = enabled && available < limit && hasNextPage && !isError;
    useEffect(() => {
        if (restoring && !isFetching) void fetchNextPage({ cancelRefetch: false });
    }, [restoring, available, isFetching, fetchNextPage]);
    const rows = data?.pages.slice(0, shown).flatMap(page => page.content || []) ?? [];
    const more = () => {
        if (restoring) return;
        if (isError && shown === available) void fetchNextPage({ cancelRefetch: false });
        setLimit(shown + 1);
    };
    return { shown, items: [...new Map(rows.map(row => [row.id, row])).values()], busy: restoring || isFetching,
        hasMore: available > shown || hasNextPage, more };
}

export function useReplyPosition(container: RefObject<HTMLElement | null>, readPosition: ReturnType<typeof useReplyVisit>['readPosition'], ready: boolean) {
    useLayoutEffect(() => {
        const list = container.current;
        if (!ready || !list) return;
        const pending = readPosition();
        if (!pending) return;
        const { visit: saved, finish } = pending;
        let frame: number;
        const stop = () => {
            finish();
            cleanup();
        };
        // StrictMode가 다음 프레임 전에 효과를 다시 붙일 때 복귀 정보를 잃지 않아요.
        const cleanup = () => {
            cancelAnimationFrame(frame);
            observer.disconnect();
            clearTimeout(timer);
            window.removeEventListener('wheel', stop);
            window.removeEventListener('touchstart', stop);
            window.removeEventListener('pointerdown', stop);
            window.removeEventListener('keydown', stop);
        };
        const schedule = () => {
            cancelAnimationFrame(frame);
            frame = requestAnimationFrame(() => {
                if (list.getAttribute('aria-busy') === 'true' || list.querySelector('.reserve-feed-replies-inner[aria-busy="true"]')) return;
                const link = list.querySelector<HTMLAnchorElement>(`[data-list-item-id="comment:${saved.anchor}"] a.reserve-feed-reply-mention`);
                // 숨겨졌던 답글이 다시 펼쳐질 때는 먼저 같은 화면을 보이고 모션이 끝난 위치로 맞춰요.
                const opening = link?.closest('.reserve-feed-replies-body')?.getAnimations?.()
                    .some(animation => animation.playState === 'running');
                if (opening) {
                    if (saved.scrollY !== window.scrollY) window.scrollTo({ top: saved.scrollY, behavior: 'instant' });
                    schedule();
                    return;
                }
                stop();
                // 답글이 사라지면 삭제 전 본문을 복원하지 않고 읽던 위치만 맞춘다.
                if (!link) {
                    if (saved.scrollY !== window.scrollY) window.scrollTo({ top: saved.scrollY, behavior: 'instant' });
                    return;
                }
                const delta = link.getBoundingClientRect().top - saved.top;
                if (Math.abs(delta) > 1) window.scrollBy({ top: delta, behavior: 'instant' });
                link.focus({ preventScroll: true });
            });
        };
        const observer = new MutationObserver(schedule);
        observer.observe(list, { subtree: true, childList: true, attributeFilter: ['aria-busy'] });
        const timer = setTimeout(stop, 8000);
        window.addEventListener('wheel', stop, { passive: true });
        window.addEventListener('touchstart', stop, { passive: true });
        window.addEventListener('pointerdown', stop, { passive: true });
        window.addEventListener('keydown', stop);
        schedule();
        return cleanup;
    }, [container, readPosition, ready]);
}
