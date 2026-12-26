import { useEffect, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import { Button, DataState, FormField, FormInput, FormModal, FormSelect } from '../common';
import { currentSession, isCurrentSession } from '../../api/sessionScope';
import api from '../../api/axios';
import useSensitiveAccountAction from '../../hooks/useSensitiveAccountAction';
import useMessage from '../../hooks/useMessage';

const banks = [{ value: 'TEST', label: '테스트 은행' }];
const initial = { bank: 'TEST', accountNumber: '', holder: '', password: '', code: '' };
const time = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hour: 'numeric', minute: '2-digit' });

export default function TestSettlementAccount({ storeId, query, onVerified }) {
    const [open, setOpen] = useState(false);
    const [form, setForm] = useState(initial);
    const [challenge, setChallenge] = useState(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const active = useRef(null);
    const sensitive = useSensitiveAccountAction();
    const { message } = useMessage();
    useEffect(() => () => active.current?.abort(), []);
    const account = query.data?.account;
    const update = (field, value) => { setForm(current => ({ ...current, [field]: value })); setError(''); };
    const clear = () => { setForm(initial); setChallenge(null); setError(''); };
    const submitDisabled = challenge ? !/^\d{6}$/.test(form.code) : !/^\d{10}$/.test(form.accountNumber) || !form.holder.trim();
    const submit = async () => {
        if (active.current || submitDisabled) return;
        const controller = new AbortController();
        active.current = controller;
        const session = currentSession();
        const signal = AbortSignal.any([session.signal, controller.signal]);
        const current = () => active.current === controller && !signal.aborted && isCurrentSession(session.epoch);
        setBusy(true);
        setError('');
        try {
            const path = `/api/business/settlements/${storeId}/account`;
            if (!challenge) {
                const { bank, accountNumber, holder, password } = form;
                const result = await sensitive.run('SETTLEMENT', password || undefined,
                    () => api.post(`${path}/challenge`, { bank, accountNumber, holder: holder.trim() }, { signal }));
                if (current()) {
                    if (!result?.id || !/^\d{6}$/.test(result.testDepositCode) || !Number.isFinite(Date.parse(result.expiresAt)))
                        throw new Error('TEST 입금 내역을 확인하지 못했어요.');
                    setChallenge(result);
                    setForm(initial);
                }
                return;
            }
            const verified = await api.post(`${path}/verify`, { challengeId: challenge.id, code: form.code }, { signal });
            if (current()) {
                if (!verified?.verificationId || !verified.maskedNumber) throw new Error('정산 계좌를 다시 확인해주세요.');
                onVerified(verified);
                setOpen(false);
                message.success('TEST 정산 계좌를 인증했어요.');
            }
        } catch (failure) {
            if (!current() || failure.name === 'AbortError') return;
            if (failure.status === 410) {
                setChallenge(null);
                setForm(initial);
                void query.refetch();
            }
            setError(failure.message || 'TEST 계좌 인증 결과를 확인하지 못했어요.');
        } finally {
            if (current()) setBusy(false);
            if (active.current === controller) active.current = null;
        }
    };

    return <section className="reserve-test-settlement-account" aria-label="TEST 정산 계좌">
        <div className="reserve-test-settlement-account-summary">
            <div>
                <h3>TEST 정산 계좌</h3>
                {query.isPending ? <p aria-live="polite">계좌를 불러오는 중이에요.</p> : !query.isError && <p>
                    {account ? `${account.bankName} ${account.maskedNumber} · 인증 완료` : '인증된 테스트 계좌가 없어요.'}
                </p>}
            </div>
            {query.isSuccess && <Button variant={account ? 'outline' : 'primary'} size="sm" onClick={() => { clear(); setOpen(true); }}>
                {account ? '계좌 변경' : '테스트 계좌 등록'}
            </Button>}
        </div>
        {query.isError && <DataState state="error" compact subject="TEST 정산 계좌" error={query.error} onRetry={query.refetch} />}
        <FormModal title={challenge ? 'TEST 입금 확인' : account ? 'TEST 정산 계좌 변경' : 'TEST 정산 계좌 등록'} open={open}
            onClose={() => setOpen(false)} afterClose={clear} onSubmit={submit} submitting={busy && !sensitive.confirming}
            submitText={challenge ? '인증 완료' : '본인 확인'} submitDisabled={submitDisabled} footer={sensitive.confirming ? null : undefined}>
            {sensitive.panel}
            {sensitive.confirming ? null : challenge ? <>
                <p>TEST 입금 내역의 인증 코드 <strong>{challenge.testDepositCode}</strong>를 {time.format(new Date(challenge.expiresAt))}까지 입력해주세요.</p>
                <FormField label={<label htmlFor="test-settlement-deposit-code">입금 인증 코드</label>} error={error}>
                    <FormInput id="test-settlement-deposit-code" inputMode="numeric" maxLength={6} value={form.code} disabled={busy}
                        onChange={event => update('code', event.target.value.replace(/\D/g, ''))} />
                </FormField>
            </> : <>
                <p>테스트 은행에서 계좌번호 0000000001 또는 0000000002와 예금주 ‘테스트 예금주’를 써주세요.</p>
                <FormField label="은행">
                    <FormSelect aria-label="은행" value={form.bank} options={banks} disabled={busy} onChange={value => update('bank', value)} />
                </FormField>
                <FormField label={<label htmlFor="test-settlement-account-number">테스트 계좌번호</label>}>
                    <FormInput id="test-settlement-account-number" inputMode="numeric" maxLength={10} value={form.accountNumber}
                        disabled={busy} onChange={event => update('accountNumber', event.target.value.replace(/\D/g, ''))} />
                </FormField>
                <FormField label={<label htmlFor="test-settlement-account-holder">예금주</label>}>
                    <FormInput id="test-settlement-account-holder" maxLength={40} value={form.holder} disabled={busy}
                        onChange={event => update('holder', event.target.value)} />
                </FormField>
                <FormField label={<label htmlFor="test-settlement-password">현재 비밀번호</label>} error={error}>
                    <FormInput id="test-settlement-password" type="password" autoComplete="current-password" maxLength={64} value={form.password}
                        placeholder="이메일 로그인으로 본인 확인할 때 입력해주세요" disabled={busy}
                        onChange={event => update('password', event.target.value)} />
                </FormField>
            </>}
        </FormModal>
    </section>;
}

TestSettlementAccount.propTypes = { storeId: PropTypes.number.isRequired, query: PropTypes.object.isRequired, onVerified: PropTypes.func.isRequired };
