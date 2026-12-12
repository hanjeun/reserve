import { useId, useRef } from 'react';
import useDebounce from './useDebounce';

export default function useSearchInput(query, active, onActive) {
    const listId = useId();
    const listRef = useRef(null);
    const debouncedQuery = useDebounce(query, 400);

    const moveSelection = (step, count) => {
        const index = Math.max(-1, Math.min(active + step, count - 1));
        onActive(index);
        const list = listRef.current;
        const option = list?.children[index];
        if (!option) return;
        // 페이지 위치를 유지하고 목록 안에서만 선택 결과를 드러낸다.
        const bottom = option.offsetTop + option.offsetHeight;
        if (option.offsetTop < list.scrollTop) list.scrollTop = option.offsetTop;
        else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
    };

    return { listId, listRef, debouncedQuery, moveSelection };
}
