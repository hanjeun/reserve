import { useRef, type KeyboardEvent } from 'react';

type RadioGroup<T> = {
    options: readonly { value: T; disabled?: boolean }[];
    value?: T;
    onChange: (value: T) => void;
    disabled?: boolean;
};

export default function useRadioGroupNavigation<T extends string | number>({ options, value, onChange, disabled }: RadioGroup<T>) {
    const buttons = useRef<(HTMLButtonElement | null)[]>([]);
    const enabled = options.flatMap((option, index) => !disabled && !option.disabled ? [index] : []);
    const selected = options.findIndex(option => option.value === value);
    const tabStop = enabled.includes(selected) ? selected : enabled[0];

    return (index: number) => ({
        ref: (node: HTMLButtonElement | null) => { buttons.current[index] = node; },
        tabIndex: index === tabStop ? 0 : -1,
        onKeyDown: (event: KeyboardEvent<HTMLButtonElement> & { isComposing?: boolean }) => {
            if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
                || !enabled.includes(index)) return;
            const position = enabled.indexOf(index);
            let target: number;
            if (event.key === 'Home') target = enabled[0];
            else if (event.key === 'End') target = enabled.at(-1)!;
            else if (event.key === 'ArrowRight' || event.key === 'ArrowDown') target = enabled[(position + 1) % enabled.length];
            else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') target = enabled[(position - 1 + enabled.length) % enabled.length];
            else return;
            event.preventDefault();
            event.stopPropagation();
            buttons.current[target]?.focus();
            if (options[target].value !== value) onChange(options[target].value);
        },
    });
}
