import { useId, useRef } from 'react';
import useDebounce from './useDebounce';

export default function useSearchInput(query: string, active: number, onActive: (index: number) => void) {
    const listId = useId();
    const listRef = useRef<HTMLDivElement>(null);
    const debouncedQuery: string = useDebounce(query, 400);

    const moveSelection = (step: number, count: number) => {
        const index = Math.max(-1, Math.min(active + step, count - 1));
        onActive(index);
        const list = listRef.current;
        const option = list?.children[index];
        if (!list || !(option instanceof HTMLElement)) return;
        // 페이지 위치를 유지하고 목록 안에서만 선택 결과를 드러낸다.
        const bottom = option.offsetTop + option.offsetHeight;
        if (option.offsetTop < list.scrollTop) list.scrollTop = option.offsetTop;
        else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
    };

    return { listId, listRef, debouncedQuery, moveSelection };
}
