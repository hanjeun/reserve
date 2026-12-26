import { useState, useCallback } from 'react';

type FormErrors = Record<string, string | undefined>;

/** AntD Form에서는 자체 rules·setFields를 사용해 오류 렌더러를 중복하지 않는다. */
export default function useFormErrors(initial: FormErrors = {}) {
    const [errors, setErrors] = useState(initial);

    /*
     * 수정한 필드의 오류만 지운다. 이미 비어 있으면 같은 객체를 유지한다.
     */
    const clearError = useCallback((field: string) => {
        setErrors((prev) => (prev[field] ? { ...prev, [field]: undefined } : prev));
    }, []);

    const resetErrors = useCallback(() => setErrors({}), []);

    // 첫 오류에서 멈추지 않고 잘못된 필드를 한 번에 표시한다.
    const validate = useCallback((collect: (fields: FormErrors) => void) => {
        const next: FormErrors = {};
        collect(next);
        setErrors(next);
        return Object.keys(next).length === 0;
    }, []);

    return { errors, setErrors, validate, clearError, resetErrors };
}
