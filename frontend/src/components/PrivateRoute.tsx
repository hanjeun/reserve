import React, { useEffect, useRef, useState } from 'react';
import { Navigate, useLocation, Outlet } from 'react-router-dom';
import useAuthStore from '../store/useAuthStore';
import useMessage from '../hooks/useMessage';
import DataState from './common/DataState';
import RetryButton from './common/RetryButton';
import RouteLoadingSkeleton from './layout/RouteLoadingSkeleton';
import { saveRedirect, pathFromLocation } from '../utils/redirect';
import { isQrLoginId, QR_LOGIN_APPROVAL_PATH } from '../utils/qrLoginLink';

import type { MemberRole } from '../services';

type PrivateRouteProps = { allowedRoles?: readonly MemberRole[] };

function SessionRetry({ retryAt }: { retryAt: number }) {
    const { initializeAuth, authRestoring } = useAuthStore();
    const [now, setNow] = useState(Date.now);
    useEffect(() => {
        if (retryAt <= now) return;
        const timer = setTimeout(() => setNow(Date.now()), Math.min(1000, retryAt - Date.now()));
        return () => clearTimeout(timer);
    }, [now, retryAt]);
    const seconds = Math.ceil((retryAt - now) / 1000);
    return <RetryButton className="reserve-data-state__retry" onRetry={initializeAuth} loading={authRestoring}
        disabled={seconds > 0} aria-live="off">
        {seconds > 0 ? `${seconds}초 후 다시 불러오기` : '다시 불러오기'}
    </RetryButton>;
}

/**
 * 인증 및 역할 기반 라우트 가드
 * - 비로그인 → /login 리다이렉트 (로그인 후 다시 이 페이지로 돌아오도록 경로를 저장)
 * - 약관 미동의 → /signup/social 강제 이동
 * - 역할 불일치 → / 리다이렉트 + 메시지 1회
 */
const PrivateRoute = ({ allowedRoles }: PrivateRouteProps): React.ReactElement => {
    const { isLoggedIn, user, isLoggingOut, authRestoring, startupFailure } = useAuthStore();
    const location = useLocation();
    const { message } = useMessage();
    const notifiedRef = useRef(false);

    const roleBlocked = isLoggedIn
        && Boolean(allowedRoles?.length)
        && !allowedRoles?.some(role => role === user?.role);

    // 소셜 로그인 약관 미동의 체크
    const termsNotAgreed = isLoggedIn && user?.termsAgreed === false;

    useEffect(() => {
        if (roleBlocked && !notifiedRef.current) {
            notifiedRef.current = true;
            message.error('접근 권한이 없어요.');
        }
    }, [roleBlocked, message]);

    if (isLoggingOut) return <Navigate to="/" replace state={{ reserveRouteMotion: 'from-left' }} />;

    if (!isLoggedIn) {
        // 확인 실패와 비로그인을 구분해 보호 화면은 닫아 두고 원래 주소에서 다시 확인해요.
        if (startupFailure) return <DataState state="error" title="로그인 상태를 확인하지 못했어요."
            error={startupFailure} retrying={authRestoring} action={<SessionRetry retryAt={startupFailure.retryAt} />} />;
        if (authRestoring) return <RouteLoadingSkeleton />;
        // 로그인 후 원래 가려던 페이지로 돌아가기 위해 경로를 저장해둔다.
        // state.from도 그대로 남기지만(이메일 로그인용), 소셜 로그인은 window.location.href로
        // 전체 페이지를 넘기므로 React Router의 state가 살아남지 못한다 — 그래서
        // sessionStorage에도 같이 저장해서 이메일/소셜 둘 다 같은 경로를 쓰게 한다.
        saveRedirect(pathFromLocation(location));
        // 사용자가 가려던 방향 그대로 로그인 화면이 이어진다(오른쪽에서). 주소로 바로 연 경우엔 이전 화면이 없어 전환도 없다.
        return <Navigate to="/login" replace state={{ from: location, prevented: true, reserveRouteMotion: 'from-right' }} />;
    }

    // 약관 미동의 유저 — 소셜 동의 페이지로 강제 이동
    if (termsNotAgreed) {
        if (location.pathname === QR_LOGIN_APPROVAL_PATH) {
            const id = new URLSearchParams(location.hash.slice(1)).get('request');
            if (isQrLoginId(id)) saveRedirect(`${QR_LOGIN_APPROVAL_PATH}#request=${id}`);
        }
        return <Navigate to="/signup/social" replace />;
    }

    if (roleBlocked) return <Navigate to="/" replace />;

    return <Outlet />;
};

export default PrivateRoute;
