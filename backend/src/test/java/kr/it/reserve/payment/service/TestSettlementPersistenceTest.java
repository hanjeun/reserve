package kr.it.reserve.payment.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.persistence.EntityManager;
import kr.it.reserve.global.common.ServiceTime;
import kr.it.reserve.global.error.PaymentException;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.member.entity.Role;
import kr.it.reserve.member.mfa.MfaService;
import kr.it.reserve.payment.dto.PortoneV2PaymentResponse;
import kr.it.reserve.payment.entity.Payment;
import kr.it.reserve.payment.repository.TestSettlementPayoutRepository;
import kr.it.reserve.reservation.entity.Reservation;
import kr.it.reserve.reservation.entity.ReservationNoShowRecord;
import kr.it.reserve.store.entity.Store;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.data.jpa.test.autoconfigure.DataJpaTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.LocalDateTime;
import java.time.LocalTime;
import java.time.YearMonth;
import java.time.ZoneOffset;
import java.util.UUID;
import javax.sql.DataSource;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

@DataJpaTest(showSql = false, properties = {"spring.datasource.driver-class-name=org.h2.Driver",
        "spring.datasource.url=jdbc:h2:mem:settlement-account;MODE=MySQL;DB_CLOSE_DELAY=-1",
        "spring.test.database.replace=none", "reserve.settlement.test-enabled=true", "reserve.settlement.test-account-enabled=true"})
@ActiveProfiles("test")
@Import({TestSettlementService.class, TestSettlementAccountService.class, TestSettlementPersistenceTest.Sql.class})
@Transactional(propagation = Propagation.NOT_SUPPORTED)
class TestSettlementPersistenceTest {
    @Autowired EntityManager entityManager;
    @Autowired PlatformTransactionManager transactions;
    @Autowired TestSettlementService settlements;
    @Autowired TestSettlementAccountService accounts;
    @Autowired TestSettlementPayoutRepository payouts;
    @Autowired DataSource db;
    @Autowired JdbcClient jdbc;
    @MockitoBean PortoneService portone;
    @MockitoBean MfaService mfa;

    @TestConfiguration(proxyBeanMethods = false)
    static class Sql {
        @Bean JdbcClient settlementJdbc(DataSource db) { return JdbcClient.create(db); }
    }

    @Test
    void approvedTestNoShowRecordsOneZeroFeeLedgerEntryAndUpdatesTheMonthlyReport() throws Exception {
        new ResourceDatabasePopulator(new ClassPathResource("db/manual/test-settlement-account.sql")).execute(db);
        var date = ServiceTime.today().minusDays(2);
        var fixture = new TransactionTemplate(transactions).execute(status -> {
            var owner = member("owner", Role.BUSINESS);
            var guest = member("guest", Role.USER);
            var store = Store.builder().owner(owner).name("합성 정산 가게").build();
            entityManager.persist(store);
            var reservation = Reservation.builder().member(guest).store(store).guestCount(1)
                    .reservationDate(date).reservationTime(LocalTime.NOON).status(Reservation.ReservationStatus.NO_SHOW)
                    .depositPaid(true).depositAmount(10_000).attendanceRefundEnabled(true).build();
            entityManager.persist(reservation);
            entityManager.persist(new ReservationNoShowRecord(reservation.getId(), guest.getId(), store.getId(), date.atTime(16, 0)));
            var payment = Payment.builder().member(guest).reservation(reservation).amount(10_000)
                    .status(Payment.PaymentStatus.PAID).merchantUid("synthetic-settlement-payment").paidAt(LocalDateTime.now())
                    .verifiedChannelType("TEST").verifiedChannelId("synthetic-test-channel")
                    .verifiedStoreId("synthetic-test-store").verifiedDisputed(false).build();
            entityManager.persist(payment);
            reservation.setPayment(payment);
            return new Fixture(owner, store.getId(), payment.getId());
        });

        assertThat(accounts.account(fixture.store(), fixture.owner())).isNull();
        var other = new TransactionTemplate(transactions).execute(status -> member("other", Role.BUSINESS));
        assertThatThrownBy(() -> accounts.account(fixture.store(), other))
                .isInstanceOf(PaymentException.class).hasMessageContaining("본인 가게");
        String requestId = UUID.randomUUID().toString();
        assertThatThrownBy(() -> settlements.simulate(fixture.store(), fixture.payment(), requestId, fixture.owner()))
                .isInstanceOf(PaymentException.class).hasMessageContaining("인증을 먼저");
        assertThatThrownBy(() -> accounts.start(fixture.store(), fixture.owner(), "session", "TEST", "0000000001", "다른 예금주"))
                .isInstanceOf(PaymentException.class).hasMessageContaining("예금주");
        var proof = new MfaService.SensitiveProof(LocalDateTime.now(ZoneOffset.UTC).plusMinutes(2), true, "test");
        when(mfa.consumeSensitive(fixture.owner(), MfaService.SensitiveAction.SETTLEMENT)).thenReturn(proof);
        var first = accounts.start(fixture.store(), fixture.owner(), "session", "TEST", "0000000001", "테스트 예금주");
        assertThatThrownBy(() -> accounts.verify(fixture.store(), fixture.owner(), "other-session", first.id(), first.testDepositCode()))
                .isInstanceOf(PaymentException.class).hasMessageContaining("다시 시작");
        var old = accounts.verify(fixture.store(), fixture.owner(), "session", first.id(), first.testDepositCode());
        assertThat(old.maskedNumber()).endsWith("0001").doesNotContain("0000000001");
        var replacement = accounts.start(fixture.store(), fixture.owner(), "session", "TEST", "0000000002", "테스트 예금주");
        for (int attempt = 0; attempt < 3; attempt++) {
            assertThatThrownBy(() -> accounts.verify(fixture.store(), fixture.owner(), "session", replacement.id(), "000000"))
                    .isInstanceOf(PaymentException.class);
        }
        assertThatThrownBy(() -> accounts.verify(fixture.store(), fixture.owner(), "session", replacement.id(), replacement.testDepositCode()))
                .isInstanceOf(PaymentException.class);
        assertThat(accounts.account(fixture.store(), fixture.owner())).isEqualTo(old);
        var retry = accounts.start(fixture.store(), fixture.owner(), "session", "TEST", "0000000002", "테스트 예금주");
        assertThat(accounts.account(fixture.store(), fixture.owner())).isEqualTo(old);
        var confirmed = accounts.verify(fixture.store(), fixture.owner(), "session", retry.id(), retry.testDepositCode());
        assertThat(confirmed.maskedNumber()).endsWith("0002");
        assertThatThrownBy(() -> settlements.simulate(fixture.store(), fixture.payment(), requestId,
                UUID.fromString(old.verificationId()), fixture.owner())).isInstanceOf(PaymentException.class).hasMessageContaining("계좌가 바뀌었어요");
        verifyNoInteractions(portone);
        when(portone.getStoreId()).thenReturn("synthetic-test-store");
        when(portone.getPaymentInfo("synthetic-settlement-payment")).thenReturn(new ObjectMapper().readValue("""
                {"id":"synthetic-settlement-payment","status":"PAID","currency":"KRW","storeId":"synthetic-test-store",
                 "channel":{"type":"TEST","id":"synthetic-test-channel"},"amount":{"total":10000,"cancelled":0},"disputes":[]}
                """, PortoneV2PaymentResponse.class));

        var month = YearMonth.from(date);
        assertThat(settlements.monthly(fixture.store(), fixture.owner(), month).payableAmount()).isEqualTo(10_000);
        var verified = UUID.fromString(confirmed.verificationId());
        var receipt = settlements.simulate(fixture.store(), fixture.payment(), requestId, verified, fixture.owner());
        assertThat(receipt.environment()).isEqualTo("TEST");
        assertThat(receipt.amount()).isEqualTo(10_000);
        assertThat(receipt.feeAmount()).isZero();
        assertThat(settlements.simulate(fixture.store(), fixture.payment(), requestId, verified, fixture.owner())).isEqualTo(receipt);
        assertThatThrownBy(() -> settlements.simulate(fixture.store(), fixture.payment(), UUID.randomUUID().toString(), verified, fixture.owner()))
                .isInstanceOf(PaymentException.class);
        verify(portone).getPaymentInfo("synthetic-settlement-payment");
        assertThat(payouts.count()).isEqualTo(1);
        assertThat(jdbc.sql("SELECT account_verification_id FROM test_settlement_payout").query(String.class).single())
                .isEqualTo(confirmed.verificationId());
        assertThat(settlements.page(fixture.store(), fixture.owner(), 0, month).content()).singleElement().satisfies(row -> {
            assertThat(row.state()).isEqualTo(TestSettlementPolicy.State.SETTLED);
            assertThat(row.simulatedAmount()).isEqualTo(10_000);
            assertThat(row.balance()).isZero();
        });
        assertThat(settlements.monthly(fixture.store(), fixture.owner(), month)).isEqualTo(
                new TestSettlementService.MonthlySummary(month.toString(), 10_000, 0, 0, 10_000, 0, 1));
        assertThat(settlements.monthlyCsv(fixture.store(), fixture.owner(), month)).contains(",SETTLED\r\n");
        new TransactionTemplate(transactions).executeWithoutResult(status ->
                entityManager.find(Member.class, fixture.owner().getId()).rotateAuthVersion());
        assertThatThrownBy(() -> accounts.account(fixture.store(), fixture.owner()))
                .isInstanceOf(PaymentException.class).hasMessageContaining("본인 가게");
    }

    private Member member(String id, Role role) {
        var member = Member.builder().name(id).email(id + "@settlement.example.invalid").role(role).termsAgreed(true).build();
        entityManager.persist(member);
        return member;
    }

    private record Fixture(Member owner, Long store, Long payment) { }
}
