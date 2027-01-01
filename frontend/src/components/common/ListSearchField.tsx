import { useLayoutEffect, useRef, useState, type ChangeEventHandler } from 'react';
import { Input } from 'antd';
import { CloseCircleFilled, SearchOutlined } from './icons';

export type ListSearchFieldProps = {
    value?: string;
    onSubmit?: (term: string) => void;
    onChange?: ChangeEventHandler<HTMLInputElement>;
    placeholder?: string;
    disabled?: boolean;
    maxLength?: number;
};

// 이전 버전은 아이콘에서, 새 버전은 버튼 자체에서 접근 가능한 이름을 읽어요.
const clearLabel = '검색어 지우기';
const clearButton = { label: clearLabel, clearIcon: <CloseCircleFilled aria-label={clearLabel} /> };

/* 미확정 입력은 조회 조건에 넣지 않고 같은 입력 DOM과 포커스를 유지한다. */
export default function ListSearchField({
    value = '', onSubmit, onChange, placeholder = '검색', disabled = false, maxLength = 100,
}: ListSearchFieldProps) {
    const [input, setInput] = useState({ applied: value, draft: value });
    const composing = useRef(false);
    const submitted = useRef(value);
    useLayoutEffect(() => { submitted.current = value; }, [value]);
    const confirmed = typeof onSubmit === 'function';
    if (input.applied !== value) {
        setInput({ applied: value, draft: value });
    }
    const draft = confirmed ? input.draft : value;
    const submit = (next: string) => {
        if (disabled || composing.current) return;
        const term = next.trim();
        setInput({ applied: value, draft: term });
        if (term === submitted.current.trim()) return;
        submitted.current = term;
        onSubmit?.(term);
    };
    return <form className="reserve-list-search" role="search"
        aria-label={placeholder} onSubmit={event => { event.preventDefault(); if (confirmed) submit(draft); }}>
        <Input type="search" name="q" value={draft} placeholder={placeholder} aria-label={placeholder} disabled={disabled}
            maxLength={maxLength} enterKeyHint="search" autoComplete="off" variant="filled"
            prefix={confirmed ? <button type="submit" className="reserve-search-icon" aria-label="검색" disabled={disabled}>
                <SearchOutlined aria-hidden="true" /></button> : <SearchOutlined aria-hidden="true" />}
            onChange={event => {
                if (confirmed) setInput({ applied: value, draft: event.target.value });
                else onChange?.(event);
            }}
            onClear={() => { if (confirmed) submit(''); }}
            onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
            onKeyDown={event => {
                if (event.key === 'Enter' && (composing.current || event.nativeEvent.isComposing || event.keyCode === 229)) event.preventDefault();
                if (event.key === 'Escape' && confirmed && !composing.current && !event.nativeEvent.isComposing) {
                    event.preventDefault(); event.stopPropagation(); setInput({ applied: value, draft: value });
                }
            }} allowClear={clearButton} size="large" />
    </form>;
}
