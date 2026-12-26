import { useState, useEffect } from 'react';

/** 입력 중에는 이전 값을 유지해 중간 검색 요청을 줄인다. */
const useDebounce = <T>(value: T, delay = 300) => {
    const [debouncedValue, setDebouncedValue] = useState(value);

    useEffect(() => {
        const timer = setTimeout(() => {
            setDebouncedValue(value);
        }, delay);

        return () => clearTimeout(timer);
    }, [value, delay]);

    return debouncedValue;
};

export default useDebounce;
