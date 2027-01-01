import { useLayoutEffect, useRef, type MouseEvent } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';
import { currentSession, isCurrentSession } from '../api/sessionScope';
import { distanceSortParams, rememberDistanceSort } from '../utils/distanceSort';
import useGeolocation, { type LiveLocation } from './useGeolocation';
import useMessage from './useMessage';
import type { Id } from '../services';

type MemberLocation = { id?: Id; latitude?: number | string | null; longitude?: number | string | null } | null | undefined;
type ApplySort = (params: ReturnType<typeof rememberDistanceSort> & { domain?: string }) => void;

export default function useDistanceSort(user: MemberLocation, setLiveLocation: (location: LiveLocation) => void, apply: ApplySort, domain?: string) {
    const { request, requesting, cancel } = useGeolocation();
    const { key } = useLocation();
    const navigationType = useNavigationType();
    const { message } = useMessage();
    const latest = useRef<{ user: MemberLocation; apply: ApplySort; domain?: string } | null>(null);
    const pending = useRef<ReturnType<typeof request> | null>(null);

    // 뒤로·앞으로 복원한 주소를 늦게 허용된 위치로 덮어쓰지 않아요.
    useLayoutEffect(() => {
        if (navigationType !== 'POP' || !pending.current) return;
        pending.current = null;
        cancel();
    }, [cancel, key, navigationType]);

    // 권한 응답을 기다리는 동안 바뀐 필터를 살리고 떠난 화면의 저장 위치는 사용하지 않아요.
    useLayoutEffect(() => {
        latest.current = { user, apply, domain };
        return () => { latest.current = null; };
    }, [user, apply, domain]);

    const sortByDistance = async (selectedDomain?: string | MouseEvent) => {
        if (pending.current) return;
        const { epoch } = currentSession();
        const operation = request({ showError: !distanceSortParams(user) });
        pending.current = operation;
        const position = await operation;
        if (pending.current !== operation) return;
        pending.current = null;
        const current = latest.current;
        if (!current || !isCurrentSession(epoch) || current.user?.id !== user?.id) return;
        const params = distanceSortParams(position ?? current.user);
        if (!params) return;
        if (position) setLiveLocation(position);
        else message.info('마이페이지에 등록된 위치 기준으로 정렬할게요.');
        const selection = rememberDistanceSort(params);
        // 위치를 확인한 뒤 분야와 함께 적용하되, 대기 중 새로 고른 분야가 우선이에요.
        current.apply(typeof selectedDomain === 'string' && current.domain === domain
            ? { ...selection, domain: selectedDomain } : selection);
    };

    return { sortByDistance, locating: requesting };
}
