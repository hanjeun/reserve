import { createContext, useContext } from 'react';

// 페이지 밖에 그리는 대화상자에도 해당 화면의 선택 색을 전달해요.
export const FilledChoicesContext = createContext(false);

export function usesFilledChoices(pathname: string) {
    return pathname === '/my-reservations' || pathname === '/admin' || pathname === '/business';
}

export function useSegmentedClassName(extra = '') {
    const filled = useContext(FilledChoicesContext);
    return ['reserve-segmented', extra, filled && 'reserve-segmented--filled'].filter(Boolean).join(' ');
}
