package kr.it.reserve.member.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import kr.it.reserve.global.error.BusinessException;
import kr.it.reserve.global.error.PaymentException;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.member.entity.PublicBadgePreference;
import kr.it.reserve.member.entity.Role;
import kr.it.reserve.member.repository.MemberRepository;
import kr.it.reserve.payment.dto.PortoneV2PaymentResponse;
import kr.it.reserve.payment.service.PortoneService;
import kr.it.reserve.store.repository.StoreRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.core.io.ClassPathResource;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.test.util.ReflectionTestUtils;

import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class MemberPlanTestCheckoutTest {
    private static final String TEST_CARD = "channel-key-00000000-0000-4000-8000-000000000081";
    private static final String STORE_ID = "store-fixture";
    private final MemberRepository members = mock(MemberRepository.class);
    private final StoreRepository stores = mock(StoreRepository.class);
    private final MockEnvironment environment = new MockEnvironment().withProperty("reserve.business-plan.test-member-id", "81");
    private JdbcTemplate jdbc;
    private MemberPlanService plans;

    @BeforeEach
    void isolatedOrderStore() {
        var db = new DriverManagerDataSource("jdbc:h2:mem:plan_fixture_" + UUID.randomUUID() + ";DB_CLOSE_DELAY=-1", "sa", "");
        new ResourceDatabasePopulator(new ClassPathResource("db/manual/business-plan-gateway-test.sql"),
                new ClassPathResource("db/manual/business-plan-test-orders.sql")).execute(db);
        jdbc = new JdbcTemplate(db);
        plans = new MemberPlanService(members, stores, environment, new MemberPlanTestOrders(jdbc));
    }

    @Test
    void approvesOnePeriodWithoutExtendingItOnRepeatedConfirmation() {
        environment.setActiveProfiles("local");
        Member member = account(81L, "checkout@example.invalid");
        Instant before = MemberPlanService.testPeriodEnd(Instant.now().minusSeconds(1));

        assertThat(plans.get(81L).offer().testCheckoutAvailable()).isTrue();
        var paid = plans.completeTestCheckout(81L, checkout(false));
        assertThat(paid.pro()).isTrue();
        assertThat(paid.storeLimit()).isEqualTo(20);
        assertThat(paid.offer().monthlyPriceDraftWon()).isEqualTo(9_900);
        assertThat(paid.proUntil()).isBetween(before, MemberPlanService.testPeriodEnd(Instant.now().plusSeconds(1)));
        assertThat(plans.completeTestCheckout(81L, checkout(true)).proUntil()).isEqualTo(paid.proUntil());
        assertThat(plans.get(81L).testBilling().renew()).isFalse();
        assertThat(member.hasPro(paid.proUntil().minusNanos(1))).isTrue();
        assertThat(member.hasPro(paid.proUntil())).isFalse();
    }

    @Test
    void activatesOnlyAfterVerifiedTestCardApprovalAndReusesTheResult() throws Exception {
        enableGatewayTest();
        account(81L, "checkout@example.invalid");
        var portone = mock(PortoneService.class);
        when(portone.getStoreId()).thenReturn(STORE_ID);
        var gateway = new MemberPlanGatewayTestPayment(plans, portone);
        var quote = gateway.prepare(81L, gatewayCheckout());
        assertThat(quote.amount()).isEqualTo(9_900);
        assertThat(plans.get(81L).storeLimit()).isEqualTo(5);
        assertThat(gateway.prepare(81L, gatewayCheckout())).isEqualTo(quote);
        assertThatThrownBy(() -> gateway.verify(81L, quote.merchantUid())).isInstanceOf(BusinessException.class);
        assertThatThrownBy(() -> gateway.receipt(81L, quote.merchantUid())).isInstanceOf(BusinessException.class);
        assertThatThrownBy(() -> plans.completeTestCheckout(81L, checkout(false))).isInstanceOf(BusinessException.class);
        verify(portone, never()).getPaymentInfo(quote.merchantUid());

        plans.dispatchGatewayTestPayment(81L, quote.merchantUid());
        assertThat(plans.get(81L).offer().pendingTestPaymentId()).isEqualTo(quote.merchantUid());
        assertThatThrownBy(() -> plans.dispatchGatewayTestPayment(81L, quote.merchantUid())).isInstanceOf(BusinessException.class);
        var paidAt = Instant.now().truncatedTo(ChronoUnit.SECONDS);
        when(portone.getPaymentInfo(quote.merchantUid())).thenReturn(payment(quote.merchantUid(), "PAID", "TEST", 9_900, TEST_CARD, paidAt));
        var paid = gateway.verify(81L, quote.merchantUid());
        assertThat(paid.pro()).isTrue();
        assertThat(paid.storeLimit()).isEqualTo(20);
        assertThat(paid.publicBadgePreference()).isEqualTo(PublicBadgePreference.VERIFIED_BUSINESS);
        assertThat(paid.badges().verifiedBusiness()).isTrue();
        assertThat(paid.badges().pro()).isFalse();
        assertThat(paid.proUntil()).isEqualTo(MemberPlanService.testPeriodEnd(paidAt));
        assertThat(paid.testBilling()).isNull();
        assertThat(paid.testPayment()).isEqualTo(new MemberPlanService.TestPayment(quote.merchantUid(), "CARD", 9_900, paidAt, paid.proUntil()));
        assertThat(paid.offer().pendingTestPaymentId()).isNull();
        assertThat(gateway.verify(81L, quote.merchantUid())).isEqualTo(paid);
        verify(portone).getPaymentInfo(quote.merchantUid());
        assertThatThrownBy(() -> gateway.receipt(82L, quote.merchantUid())).isInstanceOf(BusinessException.class);
        assertThat(gateway.receipt(81L, quote.merchantUid()).receiptUrl()).isEqualTo("https://example.invalid/receipt");
        assertThat(jdbc.queryForObject("SELECT approved_epoch FROM member_plan_gateway_test_order", Long.class))
                .isEqualTo(paidAt.getEpochSecond());
    }

    @Test
    void resumesAnOlderPreparedOrderOnlyAtItsRecordedPrice() throws Exception {
        enableGatewayTest();
        account(81L, "checkout@example.invalid");
        String uid = "PROprevious";
        var order = new MemberPlanTestOrders.GatewayOrder(uid, STORE_ID, TEST_CARD, 19_900, "pro-card-test-v1",
                Instant.now(), false, null, false);
        new MemberPlanTestOrders(jdbc).createGatewayOrder(81L, order);

        var offer = plans.get(81L).offer();
        assertThat(offer.monthlyPriceDraftWon()).isEqualTo(9_900);
        assertThat(offer.gatewayTestResumeAmountWon()).isEqualTo(19_900);
        assertThat(offer.testPolicyVersion()).isEqualTo(order.policyVersion());
        assertThatThrownBy(() -> plans.prepareGatewayTestPayment(81L, gatewayCheckout(), STORE_ID))
                .isInstanceOf(BusinessException.class);
        var original = new MemberPlanService.TestCheckout(order.policyVersion(), order.amount(), true, false);
        assertThat(plans.prepareGatewayTestPayment(81L, original, STORE_ID).merchantUid()).isEqualTo(uid);

        plans.dispatchGatewayTestPayment(81L, uid);
        var portone = mock(PortoneService.class);
        when(portone.getStoreId()).thenReturn(STORE_ID);
        var paidAt = Instant.now().truncatedTo(ChronoUnit.SECONDS);
        when(portone.getPaymentInfo(uid)).thenReturn(payment(uid, "PAID", "TEST", order.amount(), TEST_CARD, paidAt));
        var gateway = new MemberPlanGatewayTestPayment(plans, portone);
        assertThat(gateway.verify(81L, uid).proUntil()).isEqualTo(MemberPlanService.testPeriodEnd(paidAt));
        assertThat(jdbc.queryForObject("SELECT amount FROM member_plan_gateway_test_order", Integer.class)).isEqualTo(19_900);
    }

    @Test
    void paidLiveOrMismatchedTestPaymentsCannotGrantPro() throws Exception {
        enableGatewayTest();
        account(81L, "checkout@example.invalid");
        account(82L, "other@example.invalid");
        var portone = mock(PortoneService.class);
        when(portone.getStoreId()).thenReturn(STORE_ID);
        var gateway = new MemberPlanGatewayTestPayment(plans, portone);
        var quote = gateway.prepare(81L, gatewayCheckout());
        String uid = quote.merchantUid();
        plans.dispatchGatewayTestPayment(81L, uid);
        when(portone.getStoreId()).thenReturn("different-store");
        assertThatThrownBy(() -> gateway.verify(81L, uid)).isInstanceOf(BusinessException.class);
        when(portone.getStoreId()).thenReturn(STORE_ID);
        assertThatThrownBy(() -> gateway.verify(82L, uid)).isInstanceOf(BusinessException.class);
        assertThatThrownBy(() -> gateway.verify(81L, "PROdifferent")).isInstanceOf(BusinessException.class);
        verify(portone, never()).getPaymentInfo(uid);
        var now = Instant.now();
        var observations = java.util.List.of(
                payment(uid, "PENDING", "TEST", quote.amount(), TEST_CARD, now),
                payment(uid, "PAID", "LIVE", quote.amount(), TEST_CARD, now),
                payment(uid, "PAID", "TEST", 1, TEST_CARD, now),
                payment(uid, "PAID", "TEST", quote.amount(), "wrong-test-channel", now));
        for (var observation : observations) {
            when(portone.getPaymentInfo(uid)).thenReturn(observation);
            assertThatThrownBy(() -> gateway.verify(81L, uid)).isInstanceOf(BusinessException.class);
            assertThat(plans.get(81L).pro()).isFalse();
        }
    }

    @Test
    void reopensTheSameUnpaidOrderAndReconcilesApprovalBeforeAnotherWindow() throws Exception {
        enableGatewayTest();
        account(81L, "checkout@example.invalid");
        var portone = mock(PortoneService.class);
        when(portone.getStoreId()).thenReturn(STORE_ID);
        var gateway = new MemberPlanGatewayTestPayment(plans, portone);
        var quote = gateway.prepare(81L, gatewayCheckout());
        String uid = quote.merchantUid();
        assertThat(gateway.dispatch(81L, uid, false)).isNull();
        assertThat(plans.get(81L).offer().gatewayTestMethods())
                .containsExactly(new MemberPlanService.GatewayTestMethod("CARD", TEST_CARD));
        var existing = gateway.prepare(81L, gatewayCheckout());
        assertThat(existing.merchantUid()).isEqualTo(uid);
        assertThat(existing.dispatched()).isTrue();

        var now = Instant.now().truncatedTo(ChronoUnit.SECONDS);
        var ready = payment(uid, "READY", "TEST", quote.amount(), TEST_CARD, now);
        when(portone.getPaymentInfo(uid))
                .thenThrow(new PaymentException("Missing payment", HttpStatus.NOT_FOUND))
                .thenReturn(payment(uid, "PENDING", "TEST", quote.amount(), TEST_CARD, now), ready, ready,
                        payment(uid, "PAID", "TEST", quote.amount(), TEST_CARD, now));
        assertThat(gateway.dispatch(81L, uid, true)).isNull();
        assertThatThrownBy(() -> gateway.dispatch(81L, uid, true)).isInstanceOf(BusinessException.class);
        assertThat(gateway.verify(81L, uid).offer().pendingTestPaymentId()).isEqualTo(uid);
        assertThat(gateway.dispatch(81L, uid, true)).isNull();
        assertThat(plans.get(81L).pro()).isFalse();
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM member_plan_gateway_test_order", Integer.class)).isEqualTo(1);

        var resolved = gateway.dispatch(81L, uid, true);
        assertThat(resolved.proUntil()).isEqualTo(MemberPlanService.testPeriodEnd(now));
        assertThat(resolved.offer().pendingTestPaymentId()).isNull();
        assertThat(gateway.dispatch(81L, uid, true)).isEqualTo(resolved);
    }

    @Test
    void allowsAnotherOrderOnlyAfterTheGatewayConfirmsTheFirstOrderFailed() throws Exception {
        enableGatewayTest();
        account(81L, "checkout@example.invalid");
        var portone = mock(PortoneService.class);
        when(portone.getStoreId()).thenReturn(STORE_ID);
        var gateway = new MemberPlanGatewayTestPayment(plans, portone);
        var first = gateway.prepare(81L, gatewayCheckout());
        plans.dispatchGatewayTestPayment(81L, first.merchantUid());
        assertThat(gateway.prepare(81L, gatewayCheckout()).merchantUid()).isEqualTo(first.merchantUid());

        when(portone.getPaymentInfo(first.merchantUid())).thenReturn(
                payment(first.merchantUid(), "FAILED", "TEST", first.amount(), TEST_CARD, Instant.now()));
        var closed = gateway.verify(81L, first.merchantUid());
        assertThat(closed.pro()).isFalse();
        assertThat(closed.offer().testCheckoutAvailable()).isTrue();
        var next = gateway.prepare(81L, gatewayCheckout());
        assertThat(next.merchantUid()).isNotEqualTo(first.merchantUid());
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM member_plan_gateway_test_order", Integer.class)).isEqualTo(2);
    }

    @Test
    void deployedTestRequiresBothFlagsAndAnEligibleDesignatedAccountWithoutLocalMockTables() throws Exception {
        environment.setActiveProfiles("blue", "prod");
        environment.setProperty("reserve.business-plan.enabled", "true");
        environment.setProperty("reserve.business-plan.test-card-channel-key", TEST_CARD);
        ReflectionTestUtils.setField(plans, "enabled", true);
        Member owner = account(81L, "owner@example.test");
        Member other = account(82L, "other@example.test");
        assertThat(plans.get(81L).offer().testCheckoutAvailable()).isFalse();
        environment.setProperty("reserve.business-plan.gateway-test-enabled", "true");
        environment.setProperty("reserve.business-plan.test-kcp-easy-pay-providers", "NAVERPAY, SAMSUNGPAY,UNKNOWN");
        jdbc.execute("DROP TABLE member_plan_test_order");
        assertThat(plans.get(81L).offer().gatewayTestMethods()).extracting(MemberPlanService.GatewayTestMethod::brand)
                .containsExactly("CARD", "NAVERPAY", "SAMSUNGPAY");
        assertThat(plans.get(81L).offer().gatewayTestCheckout()).isTrue();
        assertThat(plans.get(82L).offer().testCheckoutAvailable()).isFalse();
        assertDenied(owner);
        assertDenied(other);
        var portone = mock(PortoneService.class);
        when(portone.getStoreId()).thenReturn(STORE_ID);
        var gateway = new MemberPlanGatewayTestPayment(plans, portone);
        String uid = gateway.prepare(81L, gatewayCheckout()).merchantUid();
        gateway.dispatch(81L, uid, false);
        assertThatThrownBy(() -> gateway.verify(82L, uid)).isInstanceOf(BusinessException.class);
        verify(portone, never()).getPaymentInfo(uid);
        var paidAt = Instant.now().truncatedTo(ChronoUnit.SECONDS);
        when(portone.getPaymentInfo(uid)).thenReturn(payment(uid, "PAID", "TEST", 9_900, TEST_CARD, paidAt));
        var paid = gateway.verify(81L, uid);
        assertThat(paid.testPayments()).containsExactly(paid.testPayment());
        assertThat(paid.canPreviewStoreFaq()).isTrue();
        assertThat(paid.testPayment().periodEnd()).isEqualTo(paid.proUntil());
        assertThat(plans.get(82L).testPayments()).isEmpty();
        assertThatThrownBy(() -> gateway.receipt(82L, uid)).isInstanceOf(BusinessException.class);
        owner.setAccountRecoveryLink("fixture", LocalDateTime.now().plusHours(1));
        assertThat(plans.canPreviewStoreFaq(owner)).isFalse();
        assertThatThrownBy(() -> gateway.receipt(81L, uid)).isInstanceOf(BusinessException.class);
        assertThatThrownBy(() -> plans.get(81L)).isInstanceOf(BusinessException.class);
    }

    @Test
    void readsOnlyLatestApprovedOrdersAndAllowsReorderingAfterExpiry() {
        enableGatewayTest();
        Member owner = account(81L, "owner@example.invalid");
        owner.setBusinessProUntil(LocalDateTime.now(ZoneOffset.UTC).minusDays(1));
        var orders = new MemberPlanTestOrders(jdbc);
        for (int i = 0; i < 25; i++) {
            var time = Instant.now().minus(60, ChronoUnit.DAYS).plusSeconds(i);
            String id = "paid-" + i;
            orders.createGatewayOrder(81L, new MemberPlanTestOrders.GatewayOrder(
                    id, STORE_ID, TEST_CARD, 9_900, "pro-card-test-v2", time, false, null, false));
            orders.markGatewayDispatched(id);
            orders.approveGatewayOrder(id, time, MemberPlanService.testPeriodEnd(time));
        }
        assertThat(orders.approvedPayments(82L)).isEmpty();
        var reopened = plans.prepareGatewayTestPayment(81L, gatewayCheckout(), STORE_ID);
        assertThat(reopened.merchantUid()).startsWith("PRO");
        var history = plans.get(81L).testPayments();
        assertThat(history).hasSize(20);
        assertThat(history.getFirst().merchantUid()).isEqualTo("paid-24");
        assertThat(history.getLast().merchantUid()).isEqualTo("paid-5");
    }

    private void enableGatewayTest() {
        environment.setActiveProfiles("local");
        environment.setProperty("server.address", "127.0.0.1");
        environment.setProperty("reserve.business-plan.test-card-channel-key", TEST_CARD);
    }

    private MemberPlanService.TestCheckout gatewayCheckout() {
        return new MemberPlanService.TestCheckout("pro-card-test-v2", 9_900, true, false);
    }

    private PortoneV2PaymentResponse payment(String uid, String status, String channelType, int amount, String channel, Instant paidAt)
            throws Exception {
        return new ObjectMapper().readValue("""
                {"id":"%s","storeId":"%s","currency":"KRW","status":"%s","paidAt":"%s",
                 "channel":{"type":"%s","key":"%s"},"method":{"type":"PaymentMethodCard"},"amount":{"total":%d,"cancelled":0},
                 "receiptUrl":"https://example.invalid/receipt"}
                """.formatted(uid, STORE_ID, status, paidAt, channelType, channel, amount), PortoneV2PaymentResponse.class);
    }

    @Test
    void requiresTheDisplayedAmountAndPolicyBeforeRecordingAnOrder() {
        environment.setActiveProfiles("local");
        Member member = account(81L, "checkout@example.invalid");
        var offer = plans.get(81L).offer();
        assertThatThrownBy(() -> plans.completeTestCheckout(81L,
                new MemberPlanService.TestCheckout(offer.testPolicyVersion(), 9_900, false, true)))
                .isInstanceOfSatisfying(BusinessException.class, failure -> assertThat(failure.getStatus()).isEqualTo(HttpStatus.BAD_REQUEST));
        assertThatThrownBy(() -> plans.completeTestCheckout(81L,
                new MemberPlanService.TestCheckout("pro-test-v1", 9_900, true, false)))
                .isInstanceOfSatisfying(BusinessException.class, failure -> assertThat(failure.getStatus()).isEqualTo(HttpStatus.CONFLICT));
        assertThatThrownBy(() -> plans.completeTestCheckout(81L,
                new MemberPlanService.TestCheckout(offer.testPolicyVersion(), 19_900, true, false)))
                .isInstanceOfSatisfying(BusinessException.class, failure -> assertThat(failure.getStatus()).isEqualTo(HttpStatus.CONFLICT));
        assertThat(member.getBusinessProUntil()).isNull();
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM member_plan_test_order", Integer.class)).isZero();
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM member_plan_test_order_consent", Integer.class)).isZero();
    }

    @Test
    void memberCanUseProWithNoBusinessPrivileges() {
        environment.setActiveProfiles("local");
        Member member = account(81L, "member@example.invalid");
        member.setRole(Role.USER);

        assertThat(plans.get(81L).offer().testCheckoutAvailable()).isTrue();
        var paid = plans.completeTestCheckout(81L, checkout(false));
        assertThat(paid.business()).isFalse();
        assertThat(paid.storeLimit()).isZero();
        assertThat(paid.pro()).isTrue();
        assertThat(paid.badges().pro()).isTrue();
        assertThat(paid.badges().verifiedBusiness()).isFalse();
        assertThat(plans.canPreviewStoreFaq(member)).isFalse();
        assertThatThrownBy(() -> plans.ownerForRegistration(81L)).isInstanceOf(BusinessException.class);
    }

    @Test
    void showsThePrivateProBadgeAndAllowsFaqPreviewForTheSelectedLocalAdmin() {
        enableGatewayTest();
        environment.setProperty("reserve.business-plan.local-card-test-enabled", "true");
        Member admin = account(81L, "local-owner@example.test");
        admin.setRole(Role.ADMIN);
        admin.setBusinessProUntil(LocalDateTime.now(ZoneOffset.UTC).plusDays(1));
        var mapper = new ObjectMapper().findAndRegisterModules().registerModule(new DisabledPublicPlanBadges());
        assertThat(mapper.valueToTree(plans.get(81L)).path("badges").path("pro").asBoolean()).isTrue();
        assertThat(plans.canPreviewStoreFaq(admin)).isTrue();
        assertThat(plans.get(81L).canPreviewStoreFaq()).isTrue();

        Member other = account(82L, "other-owner@example.test");
        other.setRole(Role.ADMIN);
        other.setBusinessProUntil(admin.getBusinessProUntil());
        assertThat(plans.canPreviewStoreFaq(other)).isFalse();
        environment.setActiveProfiles("prod");
        assertThat(plans.canPreviewStoreFaq(admin)).isFalse();
    }

    @Test
    void keepsOtherAccountsAndDeploymentProfilesOutOfTestCheckout() {
        environment.setActiveProfiles("local");
        Member other = account(82L, "other@example.invalid");
        Member member = account(81L, "checkout@example.invalid");
        assertThat(plans.get(other.getId())).isNull();
        ReflectionTestUtils.setField(plans, "enabled", true);
        assertThat(plans.get(other.getId()).offer().testCheckoutAvailable()).isFalse();
        assertDenied(other);

        environment.setActiveProfiles("local", "prod");
        assertThat(plans.get(member.getId()).offer().testCheckoutAvailable()).isFalse();
        assertDenied(member);
    }

    @Test
    void opensTheTestCardOnlyForTheSelectedAccountInAnOptedInLoopbackPreview() {
        enableGatewayTest();
        ReflectionTestUtils.setField(plans, "enabled", true);
        Member selected = account(81L, "local-owner@example.test");
        Member other = account(82L, "other@example.test");
        assertThat(plans.get(selected.getId()).offer().testCheckoutAvailable()).isFalse();

        environment.setProperty("reserve.business-plan.local-card-test-enabled", "true");
        var offer = plans.get(selected.getId()).offer();
        assertThat(offer.testCheckoutAvailable()).isTrue();
        assertThat(offer.gatewayTestCheckout()).isTrue();
        assertThat(plans.prepareGatewayTestPayment(selected.getId(), gatewayCheckout(), STORE_ID).amount()).isEqualTo(9_900);
        assertThatThrownBy(() -> plans.completeTestCheckout(selected.getId(), checkout(false)))
                .isInstanceOfSatisfying(BusinessException.class, failure -> assertThat(failure.getStatus()).isEqualTo(HttpStatus.CONFLICT));
        assertDenied(other);

        environment.setProperty("server.address", "0.0.0.0");
        assertDenied(selected);
        enableGatewayTest();
        environment.setActiveProfiles("local", "prod");
        assertDenied(selected);
    }

    @ParameterizedTest
    @CsvSource({"naverpay, NAVERPAY, NAVER_PAY", "kakaopay, KAKAOPAY, KAKAOPAY", "samsungpay, SAMSUNGPAY, SAMSUNGPAY", "applepay, APPLEPAY, APPLEPAY"})
    void replacesOnlyAnUndispatchedDraftAndRequiresTheRecordedWalletForApproval(String setting, String brand, String provider) throws Exception {
        enableGatewayTest();
        account(81L, "checkout@example.invalid");
        String walletChannel = "channel-key-00000000-0000-4000-8000-000000000091";
        var wallet = new MemberPlanService.GatewayTestMethod(brand, walletChannel);
        var checkout = new MemberPlanService.TestCheckout("pro-card-test-v2", 9_900, true, false, wallet);
        var cardDraft = plans.prepareGatewayTestPayment(81L, gatewayCheckout(), STORE_ID);
        assertThatThrownBy(() -> plans.prepareGatewayTestPayment(81L, checkout, STORE_ID)).isInstanceOf(BusinessException.class);

        environment.setProperty("reserve.business-plan.test-" + setting + "-channel-key", walletChannel);
        var quote = plans.prepareGatewayTestPayment(81L, checkout, STORE_ID);
        assertThat(quote.paymentMethod()).isEqualTo(wallet);
        assertThat(quote.merchantUid()).isNotEqualTo(cardDraft.merchantUid());
        assertThatThrownBy(() -> plans.dispatchGatewayTestPayment(81L, cardDraft.merchantUid())).isInstanceOf(BusinessException.class);
        plans.dispatchGatewayTestPayment(81L, quote.merchantUid());
        assertThatThrownBy(() -> plans.prepareGatewayTestPayment(81L, gatewayCheckout(), STORE_ID)).isInstanceOf(BusinessException.class);

        var portone = mock(PortoneService.class);
        when(portone.getStoreId()).thenReturn(STORE_ID);
        var gateway = new MemberPlanGatewayTestPayment(plans, portone);
        var paidAt = Instant.now().truncatedTo(ChronoUnit.SECONDS);
        when(portone.getPaymentInfo(quote.merchantUid())).thenReturn(payment(quote.merchantUid(), "PAID", "TEST", 9_900, walletChannel, paidAt));
        assertThatThrownBy(() -> gateway.verify(81L, quote.merchantUid())).isInstanceOf(BusinessException.class);
        assertThat(plans.get(81L).pro()).isFalse();
        when(portone.getPaymentInfo(quote.merchantUid())).thenReturn(new ObjectMapper().readValue("""
                {"id":"%s","storeId":"%s","currency":"KRW","status":"PAID","paidAt":"%s",
                 "channel":{"type":"TEST","key":"%s"},"method":{"type":"PaymentMethodEasyPay","provider":"%s"},
                 "amount":{"total":9900,"cancelled":0}}
                """.formatted(quote.merchantUid(), STORE_ID, paidAt, walletChannel, provider), PortoneV2PaymentResponse.class));
        assertThat(gateway.verify(81L, quote.merchantUid()).proUntil()).isEqualTo(MemberPlanService.testPeriodEnd(paidAt));
    }

    @Test
    void usesTheKoreanCalendarMonthAtMonthEnd() {
        Instant january31Kst = Instant.parse("2026-01-31T03:00:00Z");
        assertThat(MemberPlanService.testPeriodEnd(january31Kst)).isEqualTo(Instant.parse("2026-02-28T03:00:00Z"));
    }

    @Test
    void endsRenewalWithoutRemovingProAndRefundsOnlyOnce() {
        environment.setActiveProfiles("local");
        account(81L, "checkout@example.invalid");
        var original = plans.completeTestCheckout(81L, checkout(true));
        assertThat(original.testBilling().renew()).isTrue();
        assertThat(original.testBilling().fullRefundAvailable()).isTrue();
        var cancelled = plans.endTestRenewal(81L, original.proUntil());
        assertThat(cancelled.proUntil()).isEqualTo(original.proUntil());
        assertThat(cancelled.pro()).isTrue();
        assertThat(cancelled.testBilling().renew()).isFalse();
        assertThat(plans.endTestRenewal(81L, original.proUntil())).isEqualTo(cancelled);
        assertThat(plans.renewDueTestOrder(81L, original.proUntil())).isFalse();
        assertThat(jdbc.queryForMap("""
                SELECT c.policy_version, c.renewal_consented, c.terms_accepted_epoch, o.approved_epoch, o.end_epoch, o.amount
                FROM member_plan_test_order_consent c JOIN member_plan_test_order o ON c.member_id = o.member_id
                WHERE c.member_id = 81
                """)).containsEntry("POLICY_VERSION", "pro-test-v2").containsEntry("RENEWAL_CONSENTED", true)
                .containsEntry("TERMS_ACCEPTED_EPOCH", original.testBilling().fullRefundUntil().minus(7, ChronoUnit.DAYS).getEpochSecond())
                .containsEntry("APPROVED_EPOCH", original.testBilling().fullRefundUntil().minus(7, ChronoUnit.DAYS).getEpochSecond())
                .containsEntry("END_EPOCH", original.proUntil().getEpochSecond()).containsEntry("AMOUNT", 9_900);

        var refunded = plans.requestTestRefund(81L, original.proUntil());
        assertThat(refunded.pro()).isFalse();
        assertThat(refunded.testBilling().refundState()).isEqualTo("REFUNDED");
        assertThat(refunded.offer().testCheckoutAvailable()).isFalse();
        assertThat(plans.requestTestRefund(81L, original.proUntil())).isEqualTo(refunded);
        assertThat(plans.completeTestCheckout(81L, checkout(true))).isEqualTo(refunded);
    }

    @Test
    void lateRequestStopsRenewalAndPreservesThePaidPeriodForReview() {
        environment.setActiveProfiles("local");
        Member member = account(81L, "checkout@example.invalid");
        Instant paid = Instant.now().minus(8, ChronoUnit.DAYS).truncatedTo(ChronoUnit.SECONDS);
        Instant end = MemberPlanService.testPeriodEnd(paid);
        jdbc.update("""
                INSERT INTO member_plan_test_order (member_id, approved_epoch, end_epoch, amount, renew, refund_state)
                VALUES (81, ?, ?, 19900, true, 'NONE')
                """, paid.getEpochSecond(), end.getEpochSecond());
        member.setBusinessProUntil(LocalDateTime.ofInstant(end, ZoneOffset.UTC));

        assertThat(plans.get(81L).testBilling().fullRefundAvailable()).isFalse();
        var review = plans.requestTestRefund(81L, end);
        assertThat(review.testBilling().amount()).isEqualTo(19_900);
        assertThat(review.testBilling().refundState()).isEqualTo("REVIEW");
        assertThat(review.testBilling().renew()).isFalse();
        assertThat(review.proUntil()).isEqualTo(end);
        assertThat(review.pro()).isTrue();
        assertThat(plans.requestTestRefund(81L, end)).isEqualTo(review);
    }

    @Test
    void orderCannotRemoveAccessGrantedForAnotherPeriod() {
        environment.setActiveProfiles("local");
        Member member = account(81L, "checkout@example.invalid");
        var paid = plans.completeTestCheckout(81L, checkout(false));
        var extended = paid.proUntil().plus(10, ChronoUnit.DAYS);
        member.setBusinessProUntil(LocalDateTime.ofInstant(extended, ZoneOffset.UTC));
        assertThat(plans.requestTestRefund(81L, paid.proUntil()).testBilling().refundState()).isEqualTo("REVIEW");
        assertThat(plans.get(81L).proUntil()).isEqualTo(extended);
    }

    @Test
    void renewsOnceOnTheKoreanAnniversaryAndRejectsStaleRefunds() {
        environment.setActiveProfiles("local");
        Member member = account(81L, "checkout@example.invalid");
        Instant first = Instant.parse("2026-01-30T16:00:00Z");
        Instant february = Instant.parse("2026-02-27T16:00:00Z");
        Instant march = Instant.parse("2026-03-30T16:00:00Z");
        new MemberPlanTestOrders(jdbc).create(81L, new MemberPlanTestOrders.Order(first, february, 9900, true,
                MemberPlanTestOrders.Refund.NONE), "pro-test-v2");
        member.setBusinessProUntil(LocalDateTime.ofInstant(february, ZoneOffset.UTC));
        assertThat(plans.renewDueTestOrder(81L, february.minusSeconds(1))).isFalse();
        assertThat(plans.renewDueTestOrder(81L, february.plusSeconds(5))).isTrue();
        assertThat(plans.renewDueTestOrder(81L, february.plusSeconds(6))).isFalse();
        assertThat(plans.get(81L).proUntil()).isEqualTo(march);
        assertThat(plans.get(81L).testBilling().approvedAt()).isEqualTo(february.plusSeconds(5));
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM member_plan_test_past_period", Long.class)).isEqualTo(1L);
        assertThatThrownBy(() -> plans.requestTestRefund(81L, february)).isInstanceOf(BusinessException.class);
        assertThatThrownBy(() -> plans.endTestRenewal(81L, february)).isInstanceOf(BusinessException.class);
        assertThat(plans.renewDueTestOrder(81L, march)).isTrue();
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM member_plan_test_past_period", Long.class)).isEqualTo(2L);
    }

    @Test
    void neverRenewsADeployedOrCardOrderAndRequiresRecordedConsent() {
        environment.setActiveProfiles("local");
        account(81L, "checkout@example.invalid");
        var paid = plans.completeTestCheckout(81L, checkout(true));
        environment.setActiveProfiles("blue");
        assertThat(plans.renewDueTestOrder(81L, paid.proUntil())).isFalse();
        environment.setActiveProfiles("local");
        environment.setProperty("server.address", "127.0.0.1");
        environment.setProperty("reserve.business-plan.test-card-channel-key", TEST_CARD);
        assertThat(plans.renewDueTestOrder(81L, paid.proUntil())).isFalse();
        environment.setProperty("reserve.business-plan.test-card-channel-key", "");
        jdbc.update("UPDATE member_plan_test_order_consent SET renewal_consented = false");
        assertThat(plans.renewDueTestOrder(81L, paid.proUntil())).isFalse();
        assertThat(plans.get(81L).testBilling().renew()).isFalse();
        assertThat(plans.get(81L).proUntil()).isEqualTo(paid.proUntil());
    }

    @Test
    void refundsOnlyTheNewMonthAndStopsTheNextRenewal() {
        environment.setActiveProfiles("local");
        Member member = account(81L, "checkout@example.invalid");
        Instant first = Instant.now().minus(32, ChronoUnit.DAYS).truncatedTo(ChronoUnit.SECONDS);
        Instant end = MemberPlanService.testPeriodEnd(first);
        new MemberPlanTestOrders(jdbc).create(81L, new MemberPlanTestOrders.Order(first, end, 9900, true,
                MemberPlanTestOrders.Refund.NONE), "pro-test-v2");
        member.setBusinessProUntil(LocalDateTime.ofInstant(end, ZoneOffset.UTC));
        assertThat(plans.renewDueTestOrder(81L, Instant.now())).isTrue();
        Instant renewed = plans.get(81L).proUntil();
        var refunded = plans.requestTestRefund(81L, renewed);
        assertThat(refunded.testBilling().refundState()).isEqualTo("REFUNDED");
        assertThat(refunded.pro()).isFalse();
        assertThat(plans.renewDueTestOrder(81L, renewed)).isFalse();
        assertThat(plans.requestTestRefund(81L, renewed)).isEqualTo(refunded);
    }

    private void assertDenied(Member member) {
        assertThatThrownBy(() -> plans.completeTestCheckout(member.getId(), checkout(false)))
                .isInstanceOfSatisfying(BusinessException.class, failure -> assertThat(failure.getStatus()).isEqualTo(HttpStatus.NOT_FOUND));
        assertThatThrownBy(() -> plans.endTestRenewal(member.getId(), Instant.EPOCH)).isInstanceOfSatisfying(BusinessException.class,
                failure -> assertThat(failure.getStatus()).isEqualTo(HttpStatus.NOT_FOUND));
        assertThatThrownBy(() -> plans.requestTestRefund(member.getId(), Instant.EPOCH)).isInstanceOfSatisfying(BusinessException.class,
                failure -> assertThat(failure.getStatus()).isEqualTo(HttpStatus.NOT_FOUND));
        assertThat(member.getBusinessProUntil()).isNull();
    }

    private MemberPlanService.TestCheckout checkout(boolean renew) {
        return new MemberPlanService.TestCheckout("pro-test-v2", 9_900, true, renew);
    }

    private Member account(Long id, String email) {
        Member member = Member.builder().id(id).email(email).role(Role.BUSINESS).build();
        when(members.findActiveByIdForUpdate(id)).thenReturn(Optional.of(member));
        when(members.findByIdAndDeletedAtIsNull(id)).thenReturn(Optional.of(member));
        return member;
    }
}
