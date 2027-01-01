import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import useReducedMotion from './useReducedMotion';
import { SEARCH_MOTION_DURATION_MS } from '../components/layout/searchTransition';

/** 검색창과 본문의 진입·닫힘을 전용 검색과 메신저에서 함께 사용한다. */
export default function useSearchTransition({ inputRef, animateEntry = true, active = true }: {
    inputRef?: RefObject<Pick<HTMLElement, 'blur' | 'focus'> | null>;
    animateEntry?: boolean;
    active?: boolean;
} = {}) {
    const reducedMotion = useReducedMotion();
    const [isClosing, setIsClosing] = useState(false);
    const [hasLeft, setHasLeft] = useState(false);
    const closingRef = useRef(false);
    const exitTimerRef = useRef<number | undefined>(undefined);
    const restoreFocus = useRef(false);
    useEffect(() => () => window.clearTimeout(exitTimerRef.current), []);
    // inert가 해제된 첫 화면부터 키보드 초점이 검색창에 있어야 해요.
    useLayoutEffect(() => {
        if (isClosing || !restoreFocus.current) return;
        restoreFocus.current = false;
        if (active) inputRef?.current?.focus({ preventScroll: true });
    }, [active, inputRef, isClosing]);
    useEffect(() => {
        if (active) return;
        window.clearTimeout(exitTimerRef.current);
        closingRef.current = false;
        // 대화 뒤에 유지된 검색은 이전 퇴장을 마친 뒤 다시 연다.
        setIsClosing(false); // eslint-disable-line react-hooks/set-state-in-effect
    }, [active]);

    const leaveSearch = (leave: () => boolean | void) => {
        if (closingRef.current) return;
        closingRef.current = true;
        setHasLeft(true);
        inputRef?.current?.blur();
        // 닫히는 동안 권한이 바뀌어 이동이 취소되면 inert가 풀린 뒤 초점을 돌려요.
        const finish = () => {
            if (leave() !== false) return;
            closingRef.current = false;
            if (reducedMotion) inputRef?.current?.focus({ preventScroll: true });
            else {
                restoreFocus.current = true;
                setIsClosing(false);
            }
        };
        if (reducedMotion) {
            finish();
            return;
        }
        setIsClosing(true);
        exitTimerRef.current = window.setTimeout(finish, SEARCH_MOTION_DURATION_MS);
    };

    let motionClass = '';
    if (isClosing) motionClass = ' reserve-search-page--leaving';
    else if (!reducedMotion && !hasLeft && animateEntry) motionClass = ' reserve-search-page--entering';
    return { isClosing, leaveSearch, motionClass, reducedMotion };
}
