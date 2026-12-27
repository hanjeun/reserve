import { useEffect, useState } from 'react';

// 처음 입장 여부를 확인하는 동안만 기다린다. 서버가 확정한 순번·오류·후속 행동은 바로 보여준다.
export default function useAdmissionVisibility(open: boolean, checking: boolean) {
    const [visible, setVisible] = useState(false);
    if (visible !== open && (!open || !checking)) setVisible(open);
    useEffect(() => {
        if (!open || visible) return;
        const timer = setTimeout(() => setVisible(true), 1500);
        return () => clearTimeout(timer);
    }, [open, visible]);
    return visible;
}
