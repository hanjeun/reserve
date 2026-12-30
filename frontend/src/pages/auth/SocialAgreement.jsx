import { PageTitle, PageDescription } from '../../components/common/PageTypography';
import React, { useRef, useState } from 'react';
import { Navigate, useMatch, useNavigate, useSearchParams } from 'react-router-dom';
import { PageContainer, Button } from '../../components/common';
import RouteLoadingSkeleton from '../../components/layout/RouteLoadingSkeleton';
import SignupAgreements from './SignupAgreements';
import marketingReceipt from '../../utils/marketingReceipt';
import { useMessage } from '../../hooks';
import useDocumentTitle from '../../hooks/useDocumentTitle';
import api from '../../api/axios';
import { memberScope } from '../../api/sessionScope';
import useAuthStore from '../../store/useAuthStore';
import { logoutSession, LOGOUT_UNCONFIRMED } from '../../services/logoutSession';
import { consumeRedirect, clearRedirect } from '../../utils/redirect';
import { API_ENDPOINTS } from '../../constants';

const emptyChoices = { terms: false, privacy: false, marketing: false };

const SocialAgreement = () => {
    const navigate = useNavigate();
    const visible = useMatch('/signup/social');
    const [params] = useSearchParams();
    const { message } = useMessage();
    const { user, sessionRevision, isLoggingOut, authRestoring } = useAuthStore();
    useDocumentTitle('서비스 이용 동의');

    // 약관을 읽고 돌아올 때도 같은 계정과 세션에서 선택한 항목만 유지해요.
    const owner = `${sessionRevision}:${user?.id}`;
    const [selection, setSelection] = useState(null);
    const agreements = selection?.owner === owner ? selection.value : emptyChoices;
    const [pending, setPending] = useState(null);
    const loading = pending === owner;
    const busy = loading || isLoggingOut || authRestoring;

    const allRequired = agreements.terms && agreements.privacy;
    const submitting = useRef(null);
    const isCurrent = () => {
        const current = useAuthStore.getState();
        return user?.id != null && current.user?.id === user.id && current.sessionRevision === sessionRevision;
    };

    if (user?.id == null) {
        if (!visible) return null;
        return authRestoring || isLoggingOut ? <RouteLoadingSkeleton />
            : <Navigate to="/login" replace state={{ prevented: true }} />;
    }

    if (user.termsAgreed === true && !loading) {
        if (!visible) return null;
        if (authRestoring || isLoggingOut) return <RouteLoadingSkeleton />;
        return <Navigate to={params.get('remember') === '1' ? '/oauth2/callback?remember=1' : '/'} replace />;
    }

    const canAct = () => visible && submitting.current !== owner && isCurrent()
        && useAuthStore.getState().user?.termsAgreed !== true
        && !useAuthStore.getState().authRestoring && !useAuthStore.getState().isLoggingOut;

    const handleSubmit = async () => {
        if (!allRequired || !canAct()) return;
        submitting.current = owner;
        setPending(owner);
        try {
            const result = await api.post(API_ENDPOINTS.AUTH.AGREE_TERMS, {
                termsAgreed: allRequired,
                marketingAgreed: agreements.marketing,
            }, memberScope(user.id));
            if (!isCurrent() || useAuthStore.getState().isLoggingOut) return;
            const auth = useAuthStore.getState();
            const marketingAgreed = result?.marketingAgreed ?? agreements.marketing;
            auth.updateUser({ ...auth.user, termsAgreed: true, marketingAgreed });
            if (marketingAgreed) message.success(marketingReceipt(true, result?.marketingConsentOn));
            if (params.get('remember') === '1') {
                navigate('/oauth2/callback?remember=1', { replace: true });
                return;
            }
            if (!marketingAgreed) message.success('환영해요! RESERVE를 시작해보세요.');
            const target = consumeRedirect();
            navigate(target || '/', { replace: true, state: { reserveRouteMotion: target ? 'from-right' : 'from-left' } });
        } catch (error) {
            if (isCurrent() && !error?.isSessionExpired) message.error(error?.message || '오류가 발생했어요. 다시 시도해주세요.');
        } finally {
            if (submitting.current === owner) {
                submitting.current = null;
                setPending(null);
            }
        }
    };

    const handleLogout = async () => {
        if (!canAct()) return;
        const result = await logoutSession(sessionRevision);
        if (result === 'stale') return;
        clearRedirect();
        if (result === 'unconfirmed') message.warning(LOGOUT_UNCONFIRMED);
        navigate('/login', { replace: true });
    };

    return (
        <PageContainer size="sm" paddingTop="80px">
            <div style={{ maxWidth: 400, margin: '0 auto' }}>
                <PageTitle style={styles.title}>RESERVE 서비스 이용 동의</PageTitle>
                <PageDescription style={styles.subtitle}>
                    서비스 시작을 위해 아래 약관에 동의해주세요.
                </PageDescription>

                <SignupAgreements social value={agreements} onChange={value => setSelection({ owner, value })} disabled={busy} />

                <div className="reserve-login-actions" style={{ marginTop: 40 }}>
                    <Button variant="secondary" block disabled={loading || authRestoring} loading={isLoggingOut} onClick={handleLogout}>
                        로그아웃
                    </Button>
                    <Button variant="primary" block loading={loading} disabled={!allRequired || isLoggingOut || authRestoring} onClick={handleSubmit}>
                        시작하기
                    </Button>
                </div>
            </div>
        </PageContainer>
    );
};

const styles = {
    title:    { marginBottom: 8, },
    subtitle: { display: 'block', marginBottom: 40, },
};

export default SocialAgreement;
