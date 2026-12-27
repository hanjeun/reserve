import { useMemo, useSyncExternalStore, type ReactNode, type RefObject } from 'react';
import { Virtualizer, elementScroll, observeElementOffset, observeElementRect } from '@tanstack/react-virtual';

type Props = { viewport: RefObject<HTMLDivElement | null>; count: number; row: (index: number) => ReactNode };

// React에는 가변 인스턴스 대신 표시 범위와 높이가 바뀔 때만 새 스냅샷을 전달해요.
function visibleRows(viewport: Props['viewport'], count: number) {
    let notify: (() => void) | undefined;
    const list = new Virtualizer<HTMLDivElement, HTMLLIElement>({
        count, getScrollElement: () => viewport.current, estimateSize: () => 54, overscan: 4, gap: 8,
        initialRect: { width: 360, height: 260 }, observeElementRect, observeElementOffset, scrollToFn: elementScroll,
        onChange: () => { current = read(); notify?.(); },
    });
    const read = () => ({ height: list.getTotalSize(), items: list.getVirtualItems().map(({ index, start }) => ({ index, start })) });
    let current = read();
    return {
        snapshot: () => current,
        measure: list.measureElement,
        subscribe(listener: () => void) {
            notify = listener;
            const release = list._didMount();
            list._willUpdate();
            return () => { notify = undefined; release(); };
        },
    };
}

export default function AssistantVirtualRows({ viewport, count, row }: Props) {
    const range = useMemo(() => visibleRows(viewport, count), [viewport, count]);
    const { items, height } = useSyncExternalStore(range.subscribe, range.snapshot, range.snapshot);
    return <ul className="reserve-messenger-ai-reservations" style={{ position: 'relative', height }}>
        {items.map(item => <li key={item.index} ref={range.measure} data-index={item.index}
            aria-posinset={item.index + 1} aria-setsize={count}
            style={{ position: 'absolute', insetInline: 0, top: 0, transform: 'translateY(' + item.start + 'px)' }}>
            {row(item.index)}
        </li>)}
    </ul>;
}
