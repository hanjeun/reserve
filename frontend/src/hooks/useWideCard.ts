import { useSyncExternalStore } from 'react';
import { breakpoints } from '../styles/tokens/breakpoints';

// 화면 폭이 경계를 넘으면 골격과 본문을 지연 없이 함께 전환해요.
const subscribe = (onChange: () => void) => {
    window.addEventListener('resize', onChange);
    return () => window.removeEventListener('resize', onChange);
};

export default function useWideCard(minWidth = breakpoints.card) {
    return useSyncExternalStore(
        subscribe,
        () => window.innerWidth >= minWidth,
        () => true
    );
}
