import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import PropTypes from 'prop-types';
import { useLocation, useNavigate } from 'react-router-dom';
import api from '../../api/axios';
import { memberScope, sessionFailure } from '../../api/sessionScope';
import useAuthStore from '../../store/useAuthStore';
import { Button, FormInput, PageContainer } from '../../components/common';
import TextLink from '../../components/common/TextLink';
import { PageDescription, PageTitle } from '../../components/common/PageTypography';
import useDocumentTitle from '../../hooks/useDocumentTitle';
import { isQrLoginId, QR_LOGIN_APPROVE } from '../../utils/qrLoginLink';

type ApprovalStatus = 'idle' | 'saving' | 'approved' | 'expired' | 'changed';

function ApprovalResult({ message }: { message: string }) {
    return <div className="reserve-qr-approval-form">
        <p role="status">{message}</p>
        <TextLink to="/">RESERVE 홈</TextLink>
    </div>;
}

function ApprovalForm({ id }: { id: string }) {
    const navigate = useNavigate();
    const { user, sessionRevision, authRestoring, isLoggingOut } = useAuthStore();
    const [owner] = useState(() => ({ id: user?.id, revision: sessionRevision }));
    const changed = !owner.id || user?.id !== owner.id || sessionRevision !== owner.revision;
    const [code, setCode] = useState('');
    const [status, setStatus] = useState<ApprovalStatus>('idle');
    const [error, setError] = useState('');
    const request = useRef<AbortController | null>(null);
    useEffect(() => () => request.current?.abort(), [changed, isLoggingOut]);

    const approve = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        const current = useAuthStore.getState();
        if (request.current || status !== 'idle' || !/^[0-9]{6}$/.test(code) || current.authRestoring
            || current.isLoggingOut || !owner.id || current.user?.id !== owner.id || current.sessionRevision !== owner.revision) return;
        const controller = new AbortController();
        request.current = controller;
        setError('');
        setStatus('saving');
        try {
            await api.post<void>(QR_LOGIN_APPROVE, { id, code }, { ...memberScope(owner.id), signal: controller.signal });
            if (!controller.signal.aborted) setStatus('approved');
        } catch (failure) {
            if (controller.signal.aborted) return;
            const session = sessionFailure(failure);
            const http = session.status ?? (failure as { response?: { status?: number } })?.response?.status;
            if (session.isSessionExpired || session.isStaleSession || http === 409) setStatus('changed');
            else if (http === 410) setStatus('expired');
            else {
                setStatus('idle');
                setError((failure as { message?: string })?.message || '승인하지 못했어요. 다시 시도해주세요.');
            }
        } finally {
            request.current = null;
        }
    };

    if (changed || status === 'changed') return <ApprovalResult message="로그인 상태가 변경됐어요. 계정을 확인한 뒤 QR을 다시 스캔해주세요." />;
    if (status === 'approved') return <ApprovalResult message="로그인을 승인했어요. QR을 띄운 화면에서 계속해주세요." />;
    if (status === 'expired') return <ApprovalResult message="QR을 띄운 화면에서 새 QR을 스캔해주세요." />;
    const busy = status === 'saving' || authRestoring || isLoggingOut;
    return <>
        <PageDescription>직접 연 로그인 화면의 QR을 스캔했다면 화면에 보이는 숫자를 입력해주세요.</PageDescription>
        <form className="reserve-qr-approval-form" onSubmit={approve} data-sentry-block>
            <div className="reserve-qr-approval-field">
                <label htmlFor="qr-login-code">화면에 표시된 숫자 6자리</label>
                <FormInput id="qr-login-code" name="qr-login-code" inputMode="numeric" autoComplete="off" pattern="[0-9]{6}" maxLength={6}
                    value={code} onChange={(event: ChangeEvent<HTMLInputElement>) => {
                        setCode(event.target.value.replace(/[^0-9]/g, ''));
                        setError('');
                    }} disabled={busy} required />
                {error && <p role="alert">{error}</p>}
            </div>
            <div className="reserve-login-actions">
                <Button block variant="secondary" disabled={busy} onClick={() => navigate('/')}>RESERVE 홈</Button>
                <Button block variant="primary" htmlType="submit" loading={status === 'saving'}
                    disabled={busy || code.length !== 6}>로그인 승인</Button>
            </div>
        </form>
    </>;
}

export default function ApproveQrLogin() {
    useDocumentTitle('로그인 승인');
    const id = new URLSearchParams(useLocation().hash.slice(1)).get('request');
    return <PageContainer size="sm">
        <PageTitle>다른 기기 로그인 승인</PageTitle>
        {id && isQrLoginId(id) ? <ApprovalForm key={id} id={id} /> : <ApprovalResult message="로그인 화면에서 QR을 다시 스캔해주세요." />}
    </PageContainer>;
}

ApprovalResult.propTypes = { message: PropTypes.string.isRequired };
ApprovalForm.propTypes = { id: PropTypes.string.isRequired };
