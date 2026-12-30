import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { CloseOutlined, SearchOutlined } from '../../components/common/icons';
import AnimatedContent from '../../components/common/AnimatedContent';
import Tooltip from '../../components/common/Tooltip';

const EXIT_FALLBACK_MS = 280;

type RecentSearchProps = {
    terms: string[];
    onSearch: (term: string) => void;
    onRemove: (term: string) => void;
    onClear: () => void;
    reducedMotion: boolean;
};

export default function RecentSearches({ terms, onSearch, onRemove, onClear, reducedMotion }: RecentSearchProps) {
    const heading = useRef<HTMLHeadingElement>(null);
    const [exit, setExit] = useState<{ order: string[]; removed: string[] } | null>(null);
    const motion = reducedMotion ? null : exit;
    const rows = motion ? [
        ...motion.order.filter(term => terms.includes(term) || motion.removed.includes(term)),
        ...terms.filter(term => !motion.order.includes(term)),
    ] : terms;

    useEffect(() => {
        if (!exit) return undefined;
        const timer = window.setTimeout(() => setExit(null), EXIT_FALLBACK_MS);
        return () => window.clearTimeout(timer);
    }, [exit]);

    const deleteTerms = (event: MouseEvent<HTMLButtonElement>, term?: string) => {
        const button = event.currentTarget;
        if (document.activeElement === button) {
            let nextFocus: HTMLElement | null = heading.current;
            if (term !== undefined) {
                const buttons = Array.from(button.closest('section')?.querySelectorAll<HTMLButtonElement>('li:not([data-closing]) .reserve-search-recent-remove') ?? []);
                const index = buttons.indexOf(button);
                nextFocus = buttons[index + 1] ?? buttons[index - 1] ?? nextFocus;
            }
            nextFocus?.focus({ preventScroll: true });
        }
        if (!reducedMotion) {
            const removed = term === undefined ? terms : [term];
            setExit({ order: rows, removed: [...(motion?.removed ?? []), ...removed] });
        }
        if (term === undefined) onClear();
        else onRemove(term);
    };

    const finishExit = (term: string) => setExit(current => {
        if (!current?.removed.includes(term)) return current;
        const removed = current.removed.filter(value => value !== term);
        return removed.length ? { ...current, removed } : null;
    });

    return <section className="reserve-search-recent" aria-labelledby="search-recent-title">
        <div className="reserve-search-recent-heading">
            <h2 id="search-recent-title" ref={heading} tabIndex={-1}>최근 검색</h2>
            {terms.length > 0 && <button type="button" className="reserve-search-recent-clear"
                onClick={deleteTerms}>전체 삭제</button>}
        </div>
        <AnimatedContent motionKey={rows.length ? 'list' : 'empty'} className="reserve-search-recent-body">
            {rows.length > 0 ? <ul className="reserve-search-recent-list">
                {rows.map(term => {
                    const closing = !terms.includes(term);
                    return <li key={term} className="reserve-collapse-motion" data-enter-motion="none" data-closing={closing || undefined}
                        inert={closing || undefined} aria-hidden={closing || undefined}
                        onAnimationEnd={event => { if (closing && event.target === event.currentTarget) finishExit(term); }}>
                        <div className="reserve-collapse-clip">
                            <div className="reserve-search-recent-item">
                                <button type="button" className="reserve-search-recent-term" aria-label={`최근 검색: ${term}`} onClick={() => onSearch(term)}>
                                    <SearchOutlined aria-hidden="true" />
                                    <span>{term}</span>
                                </button>
                                <Tooltip title="최근 검색 삭제"><button type="button" className="reserve-search-recent-remove" aria-label={`최근 검색 삭제: ${term}`}
                                    onClick={event => deleteTerms(event, term)}>
                                    <CloseOutlined aria-hidden="true" />
                                </button></Tooltip>
                            </div>
                        </div>
                    </li>;
                })}
            </ul> : <p className="reserve-search-recent-empty">최근 검색한 내용이 없어요.</p>}
        </AnimatedContent>
    </section>;
}
