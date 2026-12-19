import { useLayoutEffect, useRef } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';
import { currentSession, isCurrentSession } from '../api/sessionScope';
import { distanceSortParams } from '../utils/distanceSort';
import useGeolocation from './useGeolocation';
import useMessage from './useMessage';

export default function useDistanceSort(user, setLiveLocation, apply) {
    const { request, requesting, cancel } = useGeolocation();
    const { key } = useLocation();
    const navigationType = useNavigationType();
    const { message } = useMessage();
    const latest = useRef(null);
    const pending = useRef(null);

    // 뒤로·앞으로 복원한 주소를 늦게 허용된 위치로 덮어쓰지 않아요.
    useLayoutEffect(() => {
        if (navigationType !== 'POP' || !pending.current) return;
        pending.current = null;
        cancel();
    }, [cancel, key, navigationType]);

    // 권한 응답을 기다리는 동안 바뀐 필터를 살리고 떠난 화면의 저장 위치는 사용하지 않아요.
    useLayoutEffect(() => {
        latest.current = { user, apply };
        return () => { latest.current = null; };
    }, [user, apply]);

    const sortByDistance = async () => {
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
        current.apply(params);
    };

    return { sortByDistance, locating: requesting };
}
