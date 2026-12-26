import { useId, useLayoutEffect, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import { Checkbox } from 'antd';
import { Button, FormModal } from '../common';
import GlassPreviewFace from '../common/GlassPreviewFace';
import AnimatedContent from '../common/AnimatedContent';
import FieldRequirement from '../common/FieldRequirement';
import IconTool from '../common/IconTool';
import TextLink from '../common/TextLink';
import { ModalActionGroup } from '../common/ModalActions';
import { ArrowLeftOutlined, CalendarOutlined, CheckOutlined, CreditCardOutlined, ShopOutlined, SparkleOutlined } from '../common/icons';
import PaymentCheckoutSummary from '../payment/PaymentCheckoutSummary';
import { PaymentMethodOption, PaymentMethodSelection } from '../payment/PaymentMethodDialog';
import { formatCurrency } from '../../utils';
import { cardCompanyLabel, planTestPaymentMethods, readPaymentDevice, selectedPaymentMethod } from '../../utils/paymentMethods';

export function PlanViewButton({ open, onClick }) {
    return <IconTool label="플랜 보기" icon={<SparkleOutlined aria-hidden="true" />} expanded={open} onClick={onClick} />;
}

PlanViewButton.propTypes = { open: PropTypes.bool, onClick: PropTypes.func.isRequired };

const planFeatures = items => <ul>{items.map(item => <li key={item}><CheckOutlined aria-hidden="true" /><span>{item}</span></li>)}</ul>;

export default function PlanDialog({ open, onClose, plan, atLimit = false, management = false, onTestCheckout, checkoutDisabled = false,
    testing = false, testError = false }) {
    const [checkout, setCheckout] = useState(false);
    const [consent, setConsent] = useState(null);
    const [methodId, setMethodId] = useState(null);
    const [cardCompany, setCardCompany] = useState('');
    const cardNoticeId = useId();
    const lastStage = useRef(false);
    const backTool = useRef(null);
    const checkoutCard = useRef(null);
    useLayoutEffect(() => {
        if (lastStage.current === checkout) return;
        lastStage.current = checkout;
        if (open) (checkout ? backTool.current?.querySelector('button') : checkoutCard.current)?.focus({ preventScroll: true });
    }, [checkout, open]);
    const title = checkout ? '프로 결제 안내' : '플랜 보기';
    const close = () => { if (!testing) onClose(); };
    const leaveCheckout = () => { setCheckout(false); setConsent(null); setMethodId(null); setCardCompany(''); };
    const draftPrice = plan.offer?.monthlyPriceDraftWon;
    const policyVersion = plan.offer?.testPolicyVersion;
    const gatewayTest = plan.offer?.gatewayTestCheckout === true && Boolean(onTestCheckout);
    const resumeAmount = gatewayTest ? plan.offer.gatewayTestResumeAmountWon : null;
    const checkoutAmount = resumeAmount ?? draftPrice;
    const amountLabel = draftPrice ? formatCurrency(draftPrice) : '미정';
    const checkoutAmountLabel = resumeAmount == null ? amountLabel : formatCurrency(resumeAmount);
    const pendingPaymentId = plan.offer?.pendingTestPaymentId;
    const quoteKey = typeof policyVersion === 'string' && policyVersion.trim()
        && Number.isSafeInteger(checkoutAmount) && checkoutAmount > 0 && !plan.pro && (!pendingPaymentId || gatewayTest)
        && `${gatewayTest ? 'gateway' : 'mock'}/${policyVersion}/${checkoutAmount}/${pendingPaymentId ?? ''}`;
    const termsAccepted = Boolean(quoteKey && consent?.key === quoteKey && consent.termsAccepted);
    const renew = Boolean(quoteKey && consent?.key === quoteKey && consent.renew);
    const changeConsent = change => setConsent({ key: quoteKey, termsAccepted, renew, ...change });
    const device = readPaymentDevice();
    const pendingMethod = pendingPaymentId ? plan.offer.gatewayTestMethods?.[0] : null;
    const methods = checkout && gatewayTest ? planTestPaymentMethods(plan.offer.gatewayTestMethods, device)
        .filter(method => !pendingMethod || (method.brand === pendingMethod.brand && method.channelKey === pendingMethod.channelKey)) : [];
    const selected = methods.find(method => method.id === methodId) ?? methods[0];
    const payment = selectedPaymentMethod(selected, cardCompany, device);
    const ready = Boolean(onTestCheckout && !checkoutDisabled && !testing && termsAccepted && (!gatewayTest || payment));
    const methodLabel = selected?.payMethod === 'CARD' && cardCompanyLabel(cardCompany)
        ? '카드 · ' + cardCompanyLabel(cardCompany) : selected?.label;
    const cardNotice = !management ? '마이페이지에서 테스트 결제 가능 여부를 확인할 수 있어요.' : pendingPaymentId
        ? '요금제 관리에서 새로고침을 눌러 기존 테스트 결제 결과를 확인해주세요.'
        : '테스트 카드 결제가 연결되면 진행할 수 있어요.';
    const acknowledge = <Checkbox checked={termsAccepted} disabled={checkoutDisabled || testing || !quoteKey}
        onChange={event => changeConsent({ termsAccepted: event.target.checked })}>
        <FieldRequirement required /> {gatewayTest ? '테스트 결제 금액과 이용 조건을 확인했어요.' : '모의 결제 금액과 이용·환불 조건을 확인했어요.'}
    </Checkbox>;
    const submitCheckout = () => {
        if (!ready) return;
        const terms = { policyVersion, amount: checkoutAmount, termsAccepted, renew: !gatewayTest && renew };
        if (gatewayTest) onTestCheckout(terms, payment);
        else onTestCheckout(terms);
    };
    const footer = !checkout ? null : gatewayTest ? <div className="reserve-payment-footer">
        {acknowledge}
        <Button variant="primary" size="sm" disabled={!ready} loading={testing} onClick={submitCheckout}>
            {checkoutAmountLabel} 결제하기
        </Button>
    </div> : <ModalActionGroup>
        {onTestCheckout ? <Button variant="primary" size="sm" disabled={!ready} loading={testing}
            onClick={submitCheckout}>
            모의 결제 승인
        </Button> : <Button variant="primary" size="sm" disabled aria-describedby={cardNoticeId}>
            {draftPrice ? amountLabel + ' 결제하기' : '결제하기'}
        </Button>}
    </ModalActionGroup>;

    return <FormModal title={title} open={open} onClose={close} afterClose={leaveCheckout} footer={footer}
        rootClassName={checkout ? 'reserve-plan-modal reserve-plan-modal--checkout' : 'reserve-plan-modal'}
        width={700} mobileSize="content" scrollResetKey={title}>
        {checkout && <div ref={backTool} className="reserve-plan-back">
            <IconTool label="플랜으로 돌아가기" kind="navigation" icon={<ArrowLeftOutlined aria-hidden="true" />}
                disabled={testing} onClick={leaveCheckout} />
        </div>}
        <AnimatedContent motionKey={title} className="reserve-plan-stage" direction={checkout ? 'right' : 'left'}>
        {checkout ? <><PaymentCheckoutSummary label="구독 정보" title={gatewayTest ? '테스트 결제 금액' : onTestCheckout ? '모의 결제 금액' : '월 요금 검토안'}
            amountLabel={checkoutAmountLabel} methodLabel={methodLabel}
            amountCaption={gatewayTest ? '결제 금액' : onTestCheckout ? '모의 승인 금액' : '월 요금'} rows={[
            { Icon: CreditCardOutlined, label: '요금제', value: '프로' },
            ...(plan.business ? [{ Icon: ShopOutlined, label: '가게 한도', value: plan.unlimitedStoreRegistration ? '없음' : `${plan.proStoreLimit}곳` }] : []),
            { Icon: CalendarOutlined, label: '이용 기간', value: '1개월' },
        ]}>
            {gatewayTest ? <p className="reserve-plan-description">{resumeAmount == null
                ? '테스트 결제 1회로 프로를 한 달 이용할 수 있어요.'
                  : '이 테스트 주문은 처음 준비한 금액으로 계속해요.'}</p> : onTestCheckout ? <>
                <p className="reserve-plan-description">자동 갱신에 동의하면 매달 같은 금액으로 모의 결제해요. 실제 청구는 없어요.</p>
                <p className="reserve-plan-description">해지해도 남은 기간은 이용할 수 있어요. 최근 모의 결제 후 7일 이내에는 전액 환불과 함께 프로 이용이 끝나고, 이후에는 검토를 요청할 수 있어요.</p>
            </> : <>
                <p className="reserve-plan-description">동의한 경우에만 갱신하고, 해지 후에도 남은 기간을 이용하는 방식으로 검토 중이에요.</p>
                <p className="reserve-plan-description">첫 결제 후 7일 이내 전액 환불을 요청할 수 있는 기준을 검토 중이에요.</p>
            </>}
            {onTestCheckout && !gatewayTest && <div className="reserve-reservation-consent reserve-plan-consent">
                {acknowledge}
                <Checkbox checked={renew} disabled={checkoutDisabled || testing || !quoteKey} onChange={event => changeConsent({ renew: event.target.checked })}>
                    <FieldRequirement /> 모의 자동 갱신에 동의해요.
                </Checkbox>
            </div>}
            {testError && <p role="alert" className="reserve-field-error">{gatewayTest ? '테스트' : '모의'} 결제 결과를 확인하지 못했어요.</p>}
        </PaymentCheckoutSummary>
        {gatewayTest && (methods.length ? <PaymentMethodSelection methods={methods} selectedId={selected?.id} onChange={setMethodId}
            cardCompany={cardCompany} onCardCompanyChange={setCardCompany} device={device} />
            : <p role="status" className="reserve-plan-description">이용 가능한 테스트 결제 수단이 없어요.</p>)}
        {!onTestCheckout && <section aria-label="결제 방법" className="reserve-payment-section reserve-payment-selection">
            <h3>결제 방법</h3>
            <div className="reserve-payment-methods" role="group" aria-label="결제 수단 선택">
                <PaymentMethodOption method={{ id: 'CARD', label: '카드결제', payMethod: 'CARD', testOnly: true, disabledReason: cardNotice }} selected={false} />
            </div>
            <p id={cardNoticeId} className="reserve-plan-description">{cardNotice}</p>
            {!management && <TextLink to="/my-page#plan">요금제 관리로 이동</TextLink>}
        </section>}</> : <>
            {atLimit && !plan.unlimitedStoreRegistration && <p className="reserve-plan-description" role="status">등록한 가게가 {plan.registeredStores}곳이에요. 현재 요금제는 {plan.storeLimit}곳까지 등록할 수 있어요.</p>}
            <div className="reserve-plan-comparison">
                <section className="reserve-plan-card" aria-label="무료 플랜">
                    <GlassPreviewFace />
                    <div className="reserve-plan-card-heading"><h3>무료</h3>{!plan.pro && <span>현재 플랜</span>}</div>
                    <p className="reserve-plan-price">0원 <small>/ 월</small></p>
                    {planFeatures(['가게 검색과 예약', '관심 가게와 내 예약 관리', ...(plan.business ? [
                        plan.unlimitedStoreRegistration ? '가게 등록 한도 없음' : `가게 ${plan.freeStoreLimit}곳 등록`, '가게별 예약 통계',
                    ] : ['웨이팅과 리뷰'])])}
                </section>
                <section className="reserve-plan-card reserve-plan-card--pro" aria-label="프로 플랜">
                    <GlassPreviewFace />
                    <div className="reserve-plan-card-heading">
                        <h3><SparkleOutlined aria-hidden="true" /> 프로</h3>
                        {plan.pro ? <span>현재 플랜</span>
                            : <span className="reserve-plan-card-icon" aria-hidden="true"><SparkleOutlined /></span>}
                    </div>
                    <p className="reserve-plan-price">{amountLabel} <small>/ 월 · 검토안</small></p>
                    {planFeatures(['무료 플랜의 기능', '프로 배지', ...(plan.business ? [
                        plan.unlimitedStoreRegistration ? '가게 등록 한도 없음' : `가게 ${plan.proStoreLimit}곳 등록`,
                        '지점별 예약 통계 비교와 CSV',
                        ...(!plan.unlimitedStoreRegistration || plan.canPreviewStoreFaq === true ? ['가게 AI 답변 미리보기'] : []),
                    ] : [])])}
                    {!plan.pro && <button ref={checkoutCard} type="button" className="reserve-plan-card-action"
                        aria-label="결제 안내 보기" onClick={() => setCheckout(true)} />}
                </section>
            </div>
            <p className="reserve-plan-description">{plan.unlimitedStoreRegistration ? '관리자 계정은 가게를 제한 없이 등록할 수 있어요.'
                : plan.business ? '프로가 만료되면 무료 한도를 적용해요. 등록한 가게와 기존 예약은 계속 관리할 수 있어요.'
                    : '개인 회원의 AI 혜택은 검토 중이에요.'}</p>
        </>}
        </AnimatedContent>
    </FormModal>;
}

PlanDialog.propTypes = { open: PropTypes.bool.isRequired, onClose: PropTypes.func.isRequired, plan: PropTypes.object.isRequired,
    atLimit: PropTypes.bool, management: PropTypes.bool, onTestCheckout: PropTypes.func, checkoutDisabled: PropTypes.bool,
    testing: PropTypes.bool, testError: PropTypes.bool };
