import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import PropTypes from 'prop-types';
import { useLocation } from 'react-router-dom';
import api from '../../api/axios';
import { Button, FormInput, PageContainer } from '../../components/common';
import TextLink from '../../components/common/TextLink';
import { PageDescription, PageTitle } from '../../components/common/PageTypography';
import useDocumentTitle from '../../hooks/useDocumentTitle';
import { isQrLoginId, QR_LOGIN_APPROVE } from '../../utils/qrLoginLink';

type ApprovalStatus = 'idle' | 'saving' | 'approved' | 'expired';
type ApprovalFailure = {
    isStaleSession?: boolean; isSessionExpired?: boolean; status?: number; response?: { status?: number }; message?: string;
};

function ApprovalForm({ id }: { id: string }) {
    const [code, setCode] = useState('');
    const [status, setStatus] = useState<ApprovalStatus>('idle');
    const [error, setError] = useState('');
    const request = useRef<AbortController | null>(null);
    useEffect(() => () => request.current?.abort(), []);

    const approve = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (request.current || status !== 'idle' || !/^[0-9]{6}$/.test(code)) return;
        const controller = new AbortController();
        request.current = controller;
        setError('');
        setStatus('saving');
        try {
            await api.post<void>(QR_LOGIN_APPROVE, { id, code }, { signal: controller.signal });
            if (!controller.signal.aborted) setStatus('approved');
        } catch (failure) {
            if (controller.signal.aborted || (failure as ApprovalFailure).isStaleSession || (failure as ApprovalFailure).isSessionExpired) return;
            setStatus(((failure as ApprovalFailure).status ?? (failure as ApprovalFailure).response?.status) === 410 ? 'expired' : 'idle');
            setError((failure as ApprovalFailure).message || '승인하지 못했어요. 다시 시도해주세요.');
        } finally {
            request.current = null;
        }
    };

    if (status === 'approved') return <p role="status">로그인을 승인했어요. QR을 띄운 화면에서 계속해주세요.</p>;
    if (status === 'expired') return <p role="status">QR을 띄운 화면에서 새 QR을 스캔해주세요.</p>;
    return <form onSubmit={approve}>
        <label htmlFor="qr-login-code">화면에 표시된 숫자 6자리</label>
        <FormInput id="qr-login-code" name="qr-login-code" inputMode="numeric" autoComplete="off" pattern="[0-9]{6}" maxLength={6}
            value={code} onChange={(event: ChangeEvent<HTMLInputElement>) => setCode(event.target.value)} disabled={status === 'saving'} required />
        {error && <p role="alert">{error}</p>}
        <Button variant="primary" htmlType="submit" loading={status === 'saving'} disabled={code.length !== 6}>로그인 승인</Button>
    </form>;
}

export default function ApproveQrLogin() {
    useDocumentTitle('로그인 승인');
    const id = new URLSearchParams(useLocation().hash.slice(1)).get('request');
    return <PageContainer size="sm">
        <PageTitle>다른 기기 로그인 승인</PageTitle>
        <PageDescription>직접 연 로그인 화면의 QR을 스캔했다면 화면에 보이는 숫자를 입력해주세요.</PageDescription>
        {isQrLoginId(id) ? <ApprovalForm key={id} id={id!} /> : <p role="status">로그인 화면에서 QR을 다시 스캔해주세요.</p>}
        <TextLink to="/">RESERVE 홈</TextLink>
    </PageContainer>;
}

ApprovalForm.propTypes = { id: PropTypes.string.isRequired };
