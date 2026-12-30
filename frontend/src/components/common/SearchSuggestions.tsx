import { useState, type Key, type ReactNode, type Ref } from 'react';
import useExitAnimation from '../../hooks/useExitAnimation';
import { colors, fontSize, radius } from '../../styles/tokens';
import { animation } from '../../styles/tokens/animations';

type SuggestionProps<T> = {
    id: string;
    label: string;
    listRef: Ref<HTMLDivElement>;
    open: boolean;
    results: readonly T[];
    active: number;
    onActive: (index: number) => void;
    onPick: (item: T) => void;
    describe: (item: T) => { key: Key; title: ReactNode; note?: ReactNode; detail?: ReactNode };
    icon?: ReactNode;
    source?: string;
};

export default function SearchSuggestions<T>({ id, label, listRef, open, results, active, onActive, onPick, describe, icon, source }: SuggestionProps<T>) {
    const { shouldRender, isClosing } = useExitAnimation(open, 200);
    // 닫는 중에도 마지막 목록을 유지하고 선택만 막는다.
    const [last, setLast] = useState<readonly T[]>([]);
    if (open && results !== last) setLast(results);
    if (!shouldRender) return null;
    return (
        <div ref={listRef} id={id} role="listbox" aria-label={label} tabIndex={-1}
            inert={!open || undefined} className="reserve-search-suggestions"
            onMouseDown={event => event.preventDefault()}
            style={{
                position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 1000,
                marginTop: 4, background: colors.background.paper, border: `1px solid ${colors.border.default}`,
                borderRadius: radius.lg, boxShadow: '0 8px 24px rgba(0,0,0,0.08)',
                overflow: 'hidden', maxHeight: 'min(280px, 45svh)', overflowY: 'auto', overscrollBehavior: 'contain',
                animation: isClosing ? animation.slideUpOut : animation.slideUpIn,
                pointerEvents: open ? undefined : 'none',
            }}>
            {last.map((item, index) => {
                const { key, title, note, detail } = describe(item);
                const pick = () => { if (open && results[index] === item) onPick(item); };
                return <div key={key} id={id + '-' + index} role="option" tabIndex={-1} aria-selected={index === active}
                    onMouseDown={event => { if (event.button === 0) pick(); }}
                    onClick={event => { if (event.detail === 0) pick(); }}
                    onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing && event.keyCode !== 229) pick(); }}
                    onMouseEnter={() => onActive(index)} onMouseLeave={() => onActive(-1)}
                    style={{
                        display: 'flex', alignItems: 'flex-start', gap: 10, boxSizing: 'border-box', minHeight: 44,
                        padding: '10px 14px', cursor: 'pointer', overflowWrap: 'anywhere',
                        background: index === active ? colors.gray[50] : 'transparent',
                        borderBottom: index < last.length - 1 ? `1px solid ${colors.border.light}` : 'none',
                    }}>
                    {icon}
                    <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            <span style={{ fontSize: fontSize.sm, color: colors.text.primary, fontWeight: 500 }}>{title}</span>
                            {note && <span style={{ fontSize: 11, color: colors.text.tertiary, flexShrink: 0 }}>{note}</span>}
                        </div>
                        {detail && <div style={{ fontSize: fontSize.xs, color: colors.text.tertiary, marginTop: 2 }}>{detail}</div>}
                    </div>
                </div>;
            })}
            {source && <div role="presentation" style={{ padding: '8px 14px', textAlign: 'right', fontSize: fontSize.xs, color: colors.text.tertiary }}>
                출처 · {source}
            </div>}
        </div>
    );
}
