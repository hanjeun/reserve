import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Flex } from 'antd';
import { useQuery } from '@tanstack/react-query';
import PropTypes from 'prop-types';
import { Button, DataState, FormField, FormInput, PageContainer, RefreshButton } from '../../components/common';
import Bone from '../../components/common/Bone';
import LoadingStatus from '../../components/common/LoadingStatus';
import WithdrawalRecoverySkeleton from './WithdrawalRecoverySkeleton';
import { PageDescription, PageTitle } from '../../components/common/PageTypography';
import TextLink from '../../components/common/TextLink';
import UnderlinedTextButton from '../../components/common/UnderlinedTextButton';
import { currentSession, isCurrentSession } from '../../api/sessionScope';
import { SERVICE_DOMAIN_OPTIONS } from '../../constants/categories';
import { hasOwnerAccess } from '../../constants/roles';
import useDocumentTitle from '../../hooks/useDocumentTitle';
import useMessage from '../../hooks/useMessage';
import recovery, { validWithdrawalCode, WITHDRAWAL_RECOVERY_POLICY_KEY } from '../../services/withdrawalRecoveryService';
import useAuthStore from '../../store/useAuthStore';
import { saveRecoveredStoreDraft } from '../../utils/storeDraftStorage';

const dateTime = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Seoul' });
const STATUS = { PENDING: '검토 대기', APPROVED: '승인됨', REJECTED: '반려됨' };

function storeValues(setup) {
    const { openTime, closeTime, breakStartTime, breakEndTime, ...values } = setup;
    return {
        ...Object.fromEntries(Object.entries(values).filter(([, value]) => value != null)),
        ...(openTime && closeTime ? { times: [openTime, closeTime] } : {}),
        ...(breakStartTime && breakEndTime ? { breakTimes: [breakStartTime, breakEndTime] } : {}),
    };
}

function Requests({ memberId, revision, canRegister, retentionDays }) {
    const navigate = useNavigate();
    const { message } = useMessage();
    const [code, setCode] = useState('');
    const [pending, setPending] = useState(false);
    const [error, setError] = useState('');
    const [selected, setSelected] = useState(null);
    const active = useRef(null);
    const importing = useRef(false);
    useEffect(() => () => active.current?.abort(), []);
    const requests = useQuery({
        queryKey: ['withdrawal-recovery-requests', memberId, revision],
        queryFn: ({ signal }) => recovery.requests(memberId, signal),
        gcTime: 0, retry: false,
    });
    const detail = useQuery({
        queryKey: ['withdrawal-recovery-snapshot', memberId, revision, selected?.id],
        queryFn: ({ signal }) => recovery.snapshot(memberId, selected.id, signal),
        enabled: selected != null, gcTime: 0, retry: false,
    });
    const submit = async event => {
        event.preventDefault();
        const value = code.trim();
        if (!validWithdrawalCode(value) || active.current) return;
        const session = currentSession();
        const operation = new AbortController();
        const signal = AbortSignal.any([operation.signal, session.signal]);
        active.current = operation;
        setPending(true);
        setError('');
        try {
            await recovery.submit(memberId, value, signal);
            if (!signal.aborted) {
                setCode('');
                message.success('복구 신청을 접수했어요.');
                await requests.refetch();
            }
        } catch (failure) {
            if (!signal.aborted) setError(failure.message || '복구 신청을 확인하지 못했어요.');
        } finally {
            if (active.current === operation) active.current = null;
            if (!signal.aborted) setPending(false);
        }
    };
    const importSetup = async index => {
        if (importing.current || !canRegister || !selected) return;
        const session = currentSession();
        importing.current = true;
        try {
            const snapshot = await recovery.snapshot(memberId, selected.id, session.signal);
            const setup = snapshot?.stores?.[index];
            if (!setup || !isCurrentSession(session.epoch)) return;
            const draft = await saveRecoveredStoreDraft(memberId, selected.id, index, storeValues(setup));
            if (isCurrentSession(session.epoch))
                navigate('/store/register', { state: { storeDraftResume: { key: draft.key, savedAt: draft.savedAt } } });
        } catch (failure) {
            if (isCurrentSession(session.epoch)) message.error(failure.message || '가게 설정을 임시저장하지 못했어요.');
        } finally {
            importing.current = false;
        }
    };

    return <Flex vertical gap={24}>
        <PageDescription>탈퇴할 때 저장한 복구코드로 {retentionDays}일 안에 신청할 수 있어요. 관리자 승인 후 이 계정에서 복구 자료를 열 수 있어요.</PageDescription>
        <form onSubmit={submit}>
            <Flex vertical gap={8}>
                <FormField label={<label htmlFor="withdrawal-recovery-code">탈퇴 자료 복구코드</label>} error={error}>
                    <FormInput id="withdrawal-recovery-code" name="withdrawalRecoveryCode" type="password" maxLength={64}
                        autoComplete="off" autoCapitalize="none" spellCheck={false} value={code} disabled={pending}
                        onChange={event => { setCode(event.target.value); setError(''); }} />
                </FormField>
                <Button htmlType="submit" loading={pending} disabled={!validWithdrawalCode(code.trim())}>복구 신청</Button>
            </Flex>
        </form>
        <section aria-label="내 복구 신청">
            <Flex align="center" justify="space-between">
                <h2>내 복구 신청</h2>
                <RefreshButton onReload={requests.refetch} loading={requests.isFetching} aria-label="내 복구 신청 새로고침" />
            </Flex>
            {requests.isPending ? <LoadingStatus aria-label="복구 신청을 불러오고 있어요…" aria-busy="true">
                <Bone width="74%" height={16} style={{ marginBlock: 16 }} />
            </LoadingStatus> :
                requests.isError ? <DataState state="error" compact subject="내 복구 신청" error={requests.error} onRetry={requests.refetch} /> :
                    requests.data.length ? <ul>{requests.data.map(request => <li key={request.id}>
                        <Flex gap={8} align="center" wrap>
                            <strong>{STATUS[request.status]}</strong>
                            <span>{dateTime.format(new Date(request.requestedAt))} 신청</span>
                            <span>{dateTime.format(new Date(request.expiresAt))} 만료</span>
                            {request.status === 'APPROVED' && <UnderlinedTextButton onClick={() => setSelected(request)}>자료 보기</UnderlinedTextButton>}
                        </Flex>
                    </li>)}</ul> : <p>아직 복구 신청이 없어요.</p>}
        </section>
        {selected && <section aria-label="승인된 복구 자료">
            <h2>승인된 복구 자료</h2>
            {detail.isPending ? <LoadingStatus aria-label="복구 자료를 불러오고 있어요…" aria-busy="true">
                <Bone width="70%" height={16} style={{ marginBlock: 16 }} pageLoading={false} />
                <Bone width="58%" height={16} pageLoading={false} />
            </LoadingStatus> :
                detail.isError ? <DataState state="error" compact subject="복구 자료" error={detail.error} onRetry={detail.refetch} /> : <>
                    <p>내 예약 이용 완료 {detail.data.completedReservations}건 · 취소·거절·노쇼 {detail.data.otherClosedReservations}건</p>
                    <p>내 피드 공개 글 {detail.data.publishedPosts}건 · 임시저장 {detail.data.draftPosts}건</p>
                    {detail.data.stores.length > 0 && <>
                        <h3>종료한 가게 운영 설정</h3>
                        <ul>{detail.data.stores.map((setup, index) => <li key={`${selected.id}:${index}`}>
                            <Flex gap={8} align="center" wrap>
                                <span>{SERVICE_DOMAIN_OPTIONS.find(option => option.value === setup.serviceDomain)?.label ?? '가게'} {index + 1}</span>
                                {setup.openTime && setup.closeTime && <span>{setup.openTime}–{setup.closeTime}</span>}
                                {canRegister && <UnderlinedTextButton onClick={() => importSetup(index)}>가게 등록 초안으로 쓰기</UnderlinedTextButton>}
                            </Flex>
                        </li>)}</ul>
                        {!canRegister && <TextLink to="/my-page?tab=business">사업자 인증 후 가게 등록에 쓰기</TextLink>}
                    </>}
                </>}
        </section>}
    </Flex>;
}

Requests.propTypes = { memberId: PropTypes.number.isRequired, revision: PropTypes.number.isRequired,
    canRegister: PropTypes.bool.isRequired, retentionDays: PropTypes.number.isRequired };

export default function WithdrawalRecovery() {
    useDocumentTitle('탈퇴 자료 복구');
    const user = useAuthStore(state => state.user);
    const revision = useAuthStore(state => state.sessionRevision);
    const policy = useQuery({ queryKey: WITHDRAWAL_RECOVERY_POLICY_KEY, queryFn: ({ signal }) => recovery.policy(signal),
        staleTime: 60_000, retry: false });
    return <PageContainer size="sm" paddingTop="60px">
        <PageTitle>탈퇴 자료 복구</PageTitle>
        {policy.isPending ? <LoadingStatus aria-label="복구 정책을 확인하고 있어요…" aria-busy="true">
            <WithdrawalRecoverySkeleton />
        </LoadingStatus> :
            policy.isError ? <DataState state="error" compact subject="복구 정책" error={policy.error} onRetry={policy.refetch} /> :
                policy.data?.enabled && user ? <Requests key={`${user.id}:${revision}`} memberId={user.id} revision={revision}
                    canRegister={hasOwnerAccess(user.role)} retentionDays={policy.data.retentionDays} /> :
                    <PageDescription>현재 탈퇴 자료 복구 신청을 받을 수 없어요.</PageDescription>}
    </PageContainer>;
}
