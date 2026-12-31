import { useCallback, useRef } from 'react';

export function photosChanged(saved, current) {
    const original = saved ?? [];
    return original.length !== current.length
        || current.some((photo, index) => photo.id == null || photo.id !== original[index].id);
}

// 초기값과 같은 입력·사진 순서로 되돌렸다면 닫기나 이동을 막지 않아요.
export default function useComposerChanges(form, images) {
    const baseline = useRef(null);
    const remember = useCallback((fields, photos) => {
        baseline.current = fields ? { fields, photos } : null;
    }, []);
    const hasChanges = useCallback(() => {
        if (!baseline.current) return false;
        const { fields, photos } = baseline.current;
        const current = form.getFieldsValue(true);
        return Object.keys(fields).some(key => (current[key] ?? '') !== (fields[key] ?? ''))
            || photosChanged(photos, images);
    }, [form, images]);
    return { remember, hasChanges };
}
