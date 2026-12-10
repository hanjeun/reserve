import { useEffect, useRef, useState } from 'react';
import { Checkbox, Flex } from 'antd';
import { useQuery } from '@tanstack/react-query';
import PropTypes from 'prop-types';
import { Button, DataState, FormField, FormInput, FormModal } from '../common';
import CopyableText from '../common/CopyableText';
import useSensitiveAccountAction from '../../hooks/useSensitiveAccountAction';
import useAuthStore from '../../store/useAuthStore';
import { currentSession, isCurrentSession } from '../../api/sessionScope';
import memberService from '../../services/memberService';
import recovery, { validWithdrawalCode, withdrawalLoginMethods } from '../../services/withdrawalRecoveryService';
import { oauthAuthorizationUrl, socialLoginLabel } from '../../utils/oauthAuthorization';

export default function WithdrawalRecoveryDialog({ open, onClose, onWithdrawn }) {
    const memberId = useAuthStore(state => state.user?.id);
    const revision = useAuthStore(state => state.sessionRevision);
    const methods = useQuery({
        ...withdrawalLoginMethods(memberId, revision), enabled: open && memberId != null,
    });
    const sensitive = useSensitiveAccountAction();
    const active = useRef(null);
    const [keep, setKeep] = useState(false);
    const [saved, setSaved] = useState(false);
    const [password, setPassword] = useState('');
    const [preparation, setPreparation] = useState(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    useEffect(() => () => { active.current?.abort(); }, [revision]);
    const reset = () => {
        setKeep(false);
        setSaved(false);
        setPassword('');
        setPreparation(null);
        setError('');
        setBusy(false);
    };

    const run = async action => {
        if (memberId == null || active.current) return;
        const controller = new AbortController();
        const session = currentSession();
        const signal = AbortSignal.any([controller.signal, session.signal]);
        const current = () => !signal.aborted && isCurrentSession(session.epoch) && active.current === controller;
        active.current = controller;
        setBusy(true);
        setError('');
        try {
            await action(signal, current);
        } catch (failure) {
            if (current() && failure.name !== 'AbortError') {
                if (preparation && failure.status === 428) {
                    setPreparation(null);
                    setSaved(false);
                }
                setError(failure.message || '탈퇴 요청을 확인하지 못했어요. 잠시 뒤 다시 시도해주세요.');
            }
        } finally {
            if (current()) {
                setPassword('');
                setBusy(false);
            }
            if (active.current === controller) active.current = null;
        }
    };

    const submit = () => run(async (signal, current) => {
        if (preparation) {
            if (!saved) return;
            await recovery.complete(memberId, preparation.code, signal);
            if (current()) onWithdrawn();
            return;
        }
        const result = await sensitive.run('WITHDRAW', password || undefined, () => keep
            ? recovery.prepare(memberId, signal) : memberService.deleteMember(memberId, signal));
        if (!current()) return;
        if (!keep) {
            onWithdrawn();
            return;
        }
        if (!validWithdrawalCode(result?.code) || !Number.isFinite(Date.parse(result?.confirmBy)))
            throw new Error('복구코드를 확인하지 못했어요. 본인 확인을 다시 진행해주세요.');
        setPreparation(result);
    });

    const provider = methods.data?.socialProvider;
    const socialLabel = socialLoginLabel(provider);
    const refreshSocialProof = () => run(async (signal, current) => {
        signal.throwIfAborted();
        const result = await memberService.beginLoginMethodOAuth(memberId, { provider, reauthenticate: true });
        if (!current()) return;
        const expected = '/oauth2/authorization/' + provider.toLowerCase() + '?account_link=';
        if (!result?.authorizationUrl?.startsWith(expected)) throw new Error('로그인 요청을 확인하지 못했어요.');
        window.location.assign(oauthAuthorizationUrl(provider, result.authorizationUrl.slice(expected.length)));
    });

    return <FormModal title="회원 탈퇴 전 확인" transitionName="reserve-modal-fade" open={open} onClose={() => { if (!active.current) onClose(); }}
        afterClose={reset} scrollResetKey={preparation ? 'code' : 'proof'} onSubmit={submit}
        submitText={preparation || !keep ? '탈퇴 확정' : '본인 확인 및 코드 받기'}
        submitting={busy && !sensitive.confirming} submitDisabled={preparation ? !saved : !methods.isSuccess}
        footer={sensitive.confirming ? null : undefined}>
        {sensitive.panel}
        {sensitive.confirming ? null : preparation ? <Flex vertical gap={12}>
            <p>복구코드를 안전한 곳에 저장해주세요. 탈퇴한 뒤 30일 안에 새 계정으로 로그인해 사용할 수 있어요.</p>
            <CopyableText label="탈퇴 자료 복구코드" value={preparation.code} wrap />
            <Checkbox checked={saved} disabled={busy} onChange={event => setSaved(event.target.checked)}>복구코드를 저장했어요</Checkbox>
            <p>코드를 발급받은 뒤 5분 안에 탈퇴를 확정해주세요.</p>
        </Flex> : <Flex vertical gap={12}>
            <p>탈퇴를 확정하면 즉시 로그아웃되고 로그인 정보가 제거돼요.</p>
            <p>복구를 원하면 종료한 가게의 운영 설정과 예약·피드 건수를 저장할 수 있어요. 기본 보관 기간은 탈퇴일부터 30일이에요.
                만료가 임박해 신청하면 검토를 위해 접수일부터 최대 7일까지 보관해요. 선택하지 않아도 탈퇴할 수 있어요.</p>
            <Checkbox checked={keep} disabled={busy} onChange={event => setKeep(event.target.checked)}>복구용 자료를 30일 보관할래요</Checkbox>
            {methods.isPending && <p role="status">로그인 방법을 확인하고 있어요…</p>}
            {methods.isError && <DataState state="error" compact subject="로그인 방법" error={methods.error} onRetry={methods.refetch} />}
            {methods.data?.passwordEnabled && <FormField label={<label htmlFor="withdrawal-current-password">현재 비밀번호</label>}>
                <FormInput id="withdrawal-current-password" type="password" autoComplete="current-password"
                    value={password} onChange={event => setPassword(event.target.value)} disabled={busy} maxLength={64} />
            </FormField>}
            {socialLabel && !methods.data?.socialProofFresh && <Button variant="secondary" size="sm" disabled={busy} onClick={refreshSocialProof}>
                {socialLabel} 계정으로 다시 확인
            </Button>}
        </Flex>}
        {error && !sensitive.confirming && <p role="alert" className="reserve-field-error">{error}</p>}
    </FormModal>;
}

WithdrawalRecoveryDialog.propTypes = { open: PropTypes.bool.isRequired, onClose: PropTypes.func.isRequired, onWithdrawn: PropTypes.func.isRequired };
