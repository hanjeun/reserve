import { useEffect, useEffectEvent, useRef, useState } from 'react';
import GlassPreviewFace from '../common/GlassPreviewFace';
import PropTypes from 'prop-types';
import { Typography } from 'antd';
import { useQueryClient } from '@tanstack/react-query';
import { Bone, Button, RefreshButton, SegmentedControl } from '../common';
import Switch from '../common/PreferenceSwitch';
import UnderlinedTextButton from '../common/UnderlinedTextButton';
import PlanDialog, { PlanViewButton } from './PlanDialog';
import PlanPaymentDetails from './PlanPaymentDetails';
import styles from './myPageStyles';
import memberService from '../../services/memberService';
import useAuthStore from '../../store/useAuthStore';
import { memberKeys } from '../../hooks/queryKeys';
import { invalidatePublicBadgeData } from '../../hooks/invalidateAfterWrite';
import { currentSession, isCurrentSession } from '../../api/sessionScope';
import useMessage from '../../hooks/useMessage';
import usePlanTestPayment from '../../hooks/usePlanTestPayment';
import { formatCurrency } from '../../utils';
import { paymentBrandLabel } from '../../utils/paymentMethods';

const { Text } = Typography;
const expiryDate = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'medium', timeZone: 'Asia/Seoul' });
const expiryTime = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Asia/Seoul' });
const paymentsFor = plan => plan?.testPayments?.length ? plan.testPayments : plan?.testPayment ? [plan.testPayment] : [];
const badgeOptions = admin => [
    { value: 'BOTH', label: '둘 다' },
    { value: admin ? 'ADMINISTRATOR' : 'VERIFIED_BUSINESS', label: admin ? '관리자' : '인증 사업자' },
    { value: 'PRO', label: '프로' },
    { value: 'hidden', label: '표시 안 함' },
];

export default function PlanManagement({ query, returnedPaymentId, planReturnRef }) {
    const [dialogOpen, setDialogOpen] = useState(false);
    const [detailsOpen, setDetailsOpen] = useState(false);
    const [selectedPaymentId, setSelectedPaymentId] = useState(null);
    const [pending, setPending] = useState(null);
    const [failure, setFailure] = useState(null);
    const [testResult, setTestResult] = useState(null);
    const [windowReturnId, setWindowReturnId] = useState(null);
    const localReturnRef = useRef(null);
    const lastVerifiedReturn = planReturnRef ?? localReturnRef;
    const requestPending = useRef(false);
    const client = useQueryClient();
    const { confirm } = useMessage();
    const admin = useAuthStore(state => state.user?.role === 'ADMIN');
    const { data: plan, isPending, isError, isFetching, refetch } = query;
    const selectedBadge = plan?.publicBadgesVisible ? plan.publicBadgePreference : 'hidden';
    const gatewayTest = plan?.offer?.gatewayTestCheckout === true;
    const pendingTestPaymentId = plan?.offer?.pendingTestPaymentId;
    const canReopen = gatewayTest && Boolean(pendingTestPaymentId && plan.offer.gatewayTestMethods?.length);
    const canCheckout = pendingTestPaymentId ? canReopen
        : plan?.offer?.testCheckoutAvailable === true && (gatewayTest || import.meta.env.DEV);
    const changesDisabled = Boolean(pending) || isError;
    const pendingNote = canReopen ? '결제 안내에서 기존 테스트 결제창을 다시 열 수 있어요.'
        : '새로고침으로 테스트 결제 상태를 확인할 수 있어요.';
    const payGateway = usePlanTestPayment(({ merchantUid }) => setWindowReturnId(merchantUid));
    const showPayment = merchantUid => {
        setSelectedPaymentId(merchantUid);
        setDetailsOpen(true);
    };

    const update = async (action, request) => {
        const { user, sessionRevision } = useAuthStore.getState();
        if (requestPending.current || user?.id == null || isError) return;
        requestPending.current = true;
        const { epoch } = currentSession();
        const queryKey = memberKeys.plan(user.id, sessionRevision);
        setPending(action);
        setFailure(null);
        if (action === 'checkout' || action === 'verify') setTestResult(null);
        try {
            const next = await request(user.id);
            if (!isCurrentSession(epoch)) return;
            if (!next) { await refetch(); return; }
            await client.cancelQueries({ queryKey });
            if (!isCurrentSession(epoch)) return;
            client.setQueryData(queryKey, next);
            void invalidatePublicBadgeData(client);
            if (action === 'checkout' || action === 'verify') {
                setDialogOpen(false);
                if (next.pro) {
                    const payments = paymentsFor(next);
                    const approved = pendingTestPaymentId
                        ? payments.find(entry => entry.merchantUid === pendingTestPaymentId) : payments[0];
                    // 다른 주문으로 이미 프로인 경우 복귀한 결제까지 승인됐다고 표시하지 않는다.
                    if (gatewayTest && !approved) setFailure(action);
                    else if (approved) showPayment(approved.merchantUid);
                    else setTestResult('approved');
                } else if (next.offer?.gatewayTestCheckout && next.offer.testCheckoutAvailable) setTestResult('closed');
                else if (!next.offer?.pendingTestPaymentId) setFailure(action);
            }
        } catch {
            if (isCurrentSession(epoch)) {
                setFailure(action);
                if (action !== 'verify') void refetch();
            }
        } finally {
            requestPending.current = false;
            setPending(null);
        }
    };

    const startCheckout = (checkout, method) => {
        if (gatewayTest) {
            lastVerifiedReturn.current = null;
            setWindowReturnId(null);
            setDialogOpen(false);
        }
        return update('checkout', id => gatewayTest
            ? payGateway(id, checkout, method, pendingTestPaymentId)
            : memberService.completeTestPlanCheckout(id, checkout));
    };
    const checkTestPayment = () => update('verify', id => memberService.verifyTestPlanPayment(id, pendingTestPaymentId));
    const verifyReturn = useEffectEvent(checkTestPayment);
    const returnId = windowReturnId ?? returnedPaymentId;
    useEffect(() => {
        // 복귀 값은 승인 근거가 아니므로 본인 원장의 미확정 주문과 일치할 때만 조회해요.
        if (!gatewayTest || pending || isFetching || isError || !pendingTestPaymentId || returnId !== pendingTestPaymentId
            || lastVerifiedReturn.current === returnId) return;
        let cancelled = false;
        queueMicrotask(() => {
            if (cancelled || lastVerifiedReturn.current === returnId) return;
            lastVerifiedReturn.current = returnId;
            void verifyReturn();
        });
        return () => { cancelled = true; };
    }, [gatewayTest, pending, isFetching, isError, pendingTestPaymentId, returnId, lastVerifiedReturn]);

    const billing = plan?.testBilling;
    const payments = paymentsFor(plan);
    const selectedPayment = payments.find(entry => entry.merchantUid === selectedPaymentId);
    const confirmBilling = action => {
        const { epoch } = currentSession();
        const refund = action === 'refund';
        const renewalMessage = `다음 모의 정기결제를 중단해요. ${expiryTime.format(new Date(billing.periodEnd))}까지 프로를 이용할 수 있어요.`;
        const refundMessage = billing.fullRefundAvailable
            ? `${formatCurrency(billing.amount)} 전액을 모의 환불하고 프로 이용을 종료해요.`
            : '모의 환불을 검토 요청으로 접수해요. 갱신은 중단되고 현재 이용 기간은 유지돼요.';
        confirm({
            title: refund ? '프로 모의 환불 요청' : '프로 모의 정기결제 해지',
            content: refund ? refundMessage : renewalMessage,
            okText: refund ? '환불 요청' : '갱신 해지', cancelText: '닫기', centered: true,
            okButtonProps: { danger: refund },
            onOk: () => isCurrentSession(epoch) ? update(action, id => refund
                ? memberService.requestTestPlanRefund(id, billing.periodEnd)
                : memberService.endTestPlanRenewal(id, billing.periodEnd)) : undefined,
        });
    };

    return <section id="plan" tabIndex={-1} aria-label="요금제 관리" style={styles.notificationSection} className="reserve-plan-management">
        <GlassPreviewFace />
        <div style={{ ...styles.notifRow, padding: 0, marginBottom: 12 }}>
            <Text strong style={{ ...styles.sectionTitle, marginBottom: 0 }}>요금제 관리</Text>
            <RefreshButton onReload={pendingTestPaymentId && !isError ? checkTestPayment : refetch}
                loading={isFetching || pending === 'verify'} disabled={Boolean(pending)}
                label={pendingTestPaymentId && !isError ? '테스트 결제 상태 새로고침' : '요금제 새로고침'} />
        </div>
        {isPending && <Bone height={44} width="100%" pageLoading={false} />}
        {!isPending && !plan && <p role="status" className="reserve-plan-description">
            {isError ? '요금제를 불러오지 못했어요.' : '현재 요금제 관리를 이용할 수 없어요.'}
        </p>}
        {plan && <>
            {isError && <p role="status" className="reserve-plan-description">
                요금제를 갱신하지 못해 이전 정보를 표시해요. 새로고침 후 변경할 수 있어요.
            </p>}
            <div style={styles.notifRow}>
                <div>
                    <strong>{plan.pro ? '프로' : '무료'}</strong>
                    {plan.business && <p className="reserve-plan-description">가게 {plan.registeredStores}곳 등록 · {plan.unlimitedStoreRegistration ? '등록 한도 없음' : `한도 ${plan.storeLimit}곳`}</p>}
                    {plan.proUntil && <p className="reserve-plan-description">{plan.pro ? '이용 종료일' : '이용 종료'} {expiryDate.format(new Date(plan.proUntil))}</p>}
                </div>
                <PlanViewButton open={dialogOpen} onClick={() => setDialogOpen(true)} />
            </div>
            {(plan.business || plan.pro || admin) && <div style={styles.notifRow}>
                <div><strong>배지 공개</strong><p className="reserve-plan-description">{plan.business ? '내 계정과 등록한 가게에 배지를 표시해요.' : '내 계정에 배지를 표시해요.'}</p></div>
                <Switch size="small" aria-label="배지 공개" checked={plan.publicBadgesVisible}
                    loading={pending === 'visibility'} disabled={changesDisabled}
                    onChange={visible => void update('visibility', id => memberService.setBadgeVisibility(id, visible))} />
            </div>}
            {failure === 'visibility' && <p role="alert" className="reserve-field-error">배지 공개 설정을 저장하지 못했어요.</p>}
            {plan.publicBadgePreference && <div className="reserve-plan-badge-preference" aria-busy={pending === 'badge'}>
                <SegmentedControl aria-label="대표 배지" options={badgeOptions(admin)} value={selectedBadge} disabled={changesDisabled}
                    onChange={value => {
                        if (value === selectedBadge) return;
                        if (value === 'hidden') void update('visibility', id => memberService.setBadgeVisibility(id, false));
                        else void update('badge', id => memberService.setBadgePreference(id, value));
                    }} />
            </div>}
            {failure === 'badge' && <p role="alert" className="reserve-field-error">대표 배지를 저장하지 못했어요.</p>}
            {testResult === 'approved' && plan.pro && !gatewayTest && <p role="status" className="reserve-plan-description">모의 결제가 승인됐어요.</p>}
            {testResult === 'closed' && !plan.pro && <p role="status" className="reserve-plan-description">테스트 주문이 종료됐어요.</p>}
            {pendingTestPaymentId && !isError && <p role="status" className="reserve-plan-description">
                {pending === 'verify' ? '테스트 결제 상태를 확인하고 있어요.' : pendingNote}
            </p>}
            {gatewayTest && ['checkout', 'verify'].includes(failure) && <p role="alert" className="reserve-field-error">테스트 결제 결과를 확인하지 못했어요.</p>}
            {payments.length > 0 && <section className="reserve-plan-billing" aria-label="결제 내역">
                <strong>결제 내역</strong>
                <ul className="reserve-plan-history">
                    {payments.map(payment => {
                        const approved = expiryTime.format(new Date(payment.approvedAt));
                        return <li key={payment.merchantUid}>
                            <time dateTime={payment.approvedAt}>{approved}</time>
                            <p className="reserve-plan-description">프로 1개월 · {formatCurrency(payment.amount)} · {paymentBrandLabel(payment.brand)} · TEST</p>
                            <UnderlinedTextButton onClick={() => showPayment(payment.merchantUid)}
                                aria-label={payments.length > 1 ? `${approved} 프로 결제 상세 보기` : undefined}>프로 결제 상세 보기</UnderlinedTextButton>
                        </li>;
                    })}
                </ul>
            </section>}
            {billing && <section aria-label="모의 구독 관리" className="reserve-plan-billing">
                <strong>모의 구독 관리</strong>
                <p className="reserve-plan-description">{billing.renew ? '모의 정기결제 이용 중' : '모의 정기결제 없음'} · 실제 청구는 없어요.</p>
                {billing.approvedAt && <p className="reserve-plan-description">최근 모의 결제 {expiryTime.format(new Date(billing.approvedAt))} · {formatCurrency(billing.amount)}</p>}
                {billing.refundState === 'REFUNDED' ? <p role="status" className="reserve-plan-description">{formatCurrency(billing.amount)} 모의 환불을 완료했어요.</p>
                    : <>
                        <p className="reserve-plan-description">{billing.renew ? '다음 결제 예정' : plan.pro ? '이용 종료 예정' : '이용 종료'} {expiryTime.format(new Date(billing.periodEnd))}</p>
                        {billing.refundState === 'REVIEW' && <p role="status" className="reserve-plan-description">모의 환불 검토를 접수했어요.</p>}
                        {billing.fullRefundAvailable && <p className="reserve-plan-description">전액 모의 환불 기한 {expiryTime.format(new Date(billing.fullRefundUntil))}</p>}
                        <div className="reserve-plan-billing-actions">
                            {billing.renew && <Button variant="secondary" size="sm" disabled={changesDisabled}
                                onClick={() => confirmBilling('renewal')}>정기결제 해지</Button>}
                            {billing.refundState === 'NONE' && <Button variant="secondary" size="sm" disabled={changesDisabled}
                                onClick={() => confirmBilling('refund')}>환불 요청</Button>}
                        </div>
                    </>}
                {['renewal', 'refund'].includes(failure) && <p role="alert" className="reserve-field-error">결과를 확인하지 못했어요. 요금제를 새로고침해주세요.</p>}
            </section>}
            <PlanDialog management open={dialogOpen} onClose={() => setDialogOpen(false)} plan={plan}
                onTestCheckout={canCheckout ? startCheckout : undefined} checkoutDisabled={changesDisabled}
                testing={pending === 'checkout'} testError={!gatewayTest && failure === 'checkout'} />
            {selectedPayment && <PlanPaymentDetails open={detailsOpen} onClose={() => setDetailsOpen(false)} payment={selectedPayment}
                proUntil={selectedPayment.periodEnd ?? (selectedPaymentId === plan.testPayment?.merchantUid ? plan.proUntil : undefined)} />}
        </>}
    </section>;
}

PlanManagement.propTypes = { query: PropTypes.object.isRequired, returnedPaymentId: PropTypes.string,
    planReturnRef: PropTypes.shape({ current: PropTypes.string }) };
