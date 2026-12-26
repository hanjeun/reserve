// 필터에서만 같은 항목을 다시 누르면 해당 조건의 기본값으로 돌아가요.
export function onFilterSelect<T>(value: T, defaultValue: T, onChange: (selected: T) => void) {
    return (next: T) => {
        const selected = next === value ? defaultValue : next;
        if (selected !== value) onChange(selected);
    };
}
