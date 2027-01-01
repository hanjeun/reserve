package kr.it.reserve.payment;

import jakarta.persistence.EntityManager;
import kr.it.reserve.global.persistence.CurrentLockedStateTestSupport;
import jakarta.persistence.LockModeType;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import kr.it.reserve.global.error.PaymentException;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.member.repository.MemberRepository;
import kr.it.reserve.payment.dto.PortoneV2PaymentResponse;
import kr.it.reserve.payment.entity.Payment;
import kr.it.reserve.payment.repository.PaymentRepository;
import kr.it.reserve.payment.service.PaymentService;
import kr.it.reserve.payment.service.CheckoutChannelPolicy;
import kr.it.reserve.payment.service.PortoneService;
import kr.it.reserve.payment.service.PaymentReconciliationIssueService;
import kr.it.reserve.payment.service.RefundLedgerService;
import kr.it.reserve.reservation.entity.Reservation;
import kr.it.reserve.reservation.repository.ReservationRepository;
import kr.it.reserve.store.entity.Store;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.BeforeEach;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.SimpleTransactionStatus;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.Spy;

import java.util.List;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.mockito.Mockito.lenient;
import static org.mockito.ArgumentMatchers.any;

@ExtendWith(MockitoExtension.class)
class PaymentRecoveryTest {

    private static final String MERCHANT_UID = "order-payment-recovery";
    private static final int AMOUNT = 10_000;

    @Mock private EntityManager entityManager;
    @Mock private PaymentRepository paymentRepository;
    @Mock private ReservationRepository reservationRepository;
    @Mock private MemberRepository memberRepository;
    @Mock private PortoneService portoneService;
    @Spy private CheckoutChannelPolicy checkoutChannels = new CheckoutChannelPolicy(
            "CARD=channel-key-00000000-0000-4000-8000-000000000001");
    @Mock private RefundLedgerService refundLedgerService;
    @Mock private PaymentReconciliationIssueService reconciliationIssueService;

    @Mock private PlatformTransactionManager transactionManager;

    @BeforeEach
    void transactionBoundaries() {
        CurrentLockedStateTestSupport.managedEntities(entityManager);
        lenient().when(transactionManager.getTransaction(any()))
                .thenAnswer(ignored -> new SimpleTransactionStatus());
        lenient().when(reservationRepository.findMemberIdById(100L)).thenReturn(Optional.of(200L));
        lenient().when(memberRepository.findByIdForPaymentUpdate(200L))
                .thenReturn(Optional.of(Member.builder().id(200L).build()));
    }

    @InjectMocks
    private PaymentService paymentService;

    @Test
    @DisplayName("웹훅이 확인한 PAID는 READY 결제와 예약금 상태를 함께 복구한다")
    void paidWebhookRecoversReadyPayment() {
        Reservation reservation = payableReservation(Reservation.ReservationStatus.PENDING);
        Payment payment = readyPayment(1L, reservation);
        PortoneV2PaymentResponse pgPayment = paidPgPayment();
        when(paymentRepository.findByMerchantUidForUpdate(MERCHANT_UID)).thenReturn(Optional.of(payment));

        PaymentService.PaidRecoveryResult result =
                paymentService.recoverPaidPaymentFromPg(MERCHANT_UID, pgPayment);

        assertThat(result).isEqualTo(PaymentService.PaidRecoveryResult.RECOVERED);
        assertThat(payment.getStatus()).isEqualTo(Payment.PaymentStatus.PAID);
        assertThat(payment.getImpUid()).isEqualTo("pg-tx-1");
        assertThat(reservation.getDepositPaid()).isTrue();
        assertThat(reservation.getDepositAmount()).isEqualTo(AMOUNT);
        verify(reconciliationIssueService).resolveForPayment(1L);
    }

    @Test
    void testApprovalDoesNotCollectADepositOrTriggerAnotherPayment() throws Exception {
        Reservation reservation = payableReservation(Reservation.ReservationStatus.PENDING);
        Payment payment = readyPayment(1L, reservation);
        when(paymentRepository.findByMerchantUidForUpdate(MERCHANT_UID)).thenReturn(Optional.of(payment));
        var observed = new ObjectMapper().readValue("""
                {"paymentId":"order-payment-recovery","status":"PAID","amount":{"total":10000},
                 "channel":{"type":"TEST","key":"channel-key-00000000-0000-4000-8000-000000000001"},
                 "method":{"type":"PaymentMethodCard"}}
                """, PortoneV2PaymentResponse.class);
        assertThatThrownBy(() -> paymentService.recoverPaidPaymentFromPg(MERCHANT_UID, observed))
                .isInstanceOf(PaymentException.class).hasMessageContaining("결제 수단 확인");
        assertThat(payment.getStatus()).isEqualTo(Payment.PaymentStatus.READY);
        assertThat(reservation.getDepositPaid()).isFalse();
        verify(reconciliationIssueService).recordIssue("PAID:1",
                kr.it.reserve.payment.entity.PaymentReconciliationIssue.IssueType.PAID_STATE_CONFLICT,
                1L, 100L, MERCHANT_UID, "UNVERIFIED_CHECKOUT_CHANNEL");
        org.mockito.Mockito.verifyNoInteractions(portoneService);
    }

    @Test
    @DisplayName("이미 PAID인 결제는 중복 반영하지 않고 빠진 예약금 플래그만 복구한다")
    void alreadyPaidWebhookRepairsReservationOnly() {
        Reservation reservation = payableReservation(Reservation.ReservationStatus.CONFIRMED);
        Payment payment = readyPayment(2L, reservation);
        payment.completePayment("existing-pg-tx", "Card", "Card");
        when(paymentRepository.findByMerchantUidForUpdate(MERCHANT_UID)).thenReturn(Optional.of(payment));

        PaymentService.PaidRecoveryResult result =
                paymentService.recoverPaidPaymentFromPg(MERCHANT_UID, paidPgPayment());

        assertThat(result).isEqualTo(PaymentService.PaidRecoveryResult.ALREADY_PAID);
        assertThat(payment.getImpUid()).isEqualTo("existing-pg-tx");
        assertThat(reservation.getDepositPaid()).isTrue();
    }

    @Test
    @DisplayName("이미 취소된 예약의 늦은 PAID는 자동 복원하지 않고 관리자 확인 대상으로 남긴다")
    void latePaidReservationIsNotAutoRestored() {
        Reservation reservation = payableReservation(Reservation.ReservationStatus.CANCELLED);
        Payment payment = readyPayment(3L, reservation);
        when(paymentRepository.findByMerchantUidForUpdate(MERCHANT_UID)).thenReturn(Optional.of(payment));

        var pgPayment = paidPgPayment();
        assertThatThrownBy(() -> paymentService.recoverPaidPaymentFromPg(MERCHANT_UID, pgPayment))
                .isInstanceOf(PaymentException.class)
                .hasMessageContaining("관리자 확인");

        assertThat(payment.getStatus()).isEqualTo(Payment.PaymentStatus.READY);
        assertThat(reservation.getDepositPaid()).isFalse();
        verify(reconciliationIssueService).recordIssue(
                "PAID:3",
                kr.it.reserve.payment.entity.PaymentReconciliationIssue.IssueType.LATE_PAID_RESERVATION,
                3L,
                100L,
                MERCHANT_UID,
                "CANCELLED");
    }

    @Test
    @DisplayName("만료 직전 PG가 PAID면 예약 취소 대신 결제를 복구한다")
    void expiryRecheckRecoversPaidPayment() {
        Reservation reservation = payableReservation(Reservation.ReservationStatus.PENDING);
        Payment payment = readyPayment(4L, reservation);
        stubReadyPaymentForExpiry(payment);
        PortoneV2PaymentResponse pgPayment = paidPgPayment();
        when(portoneService.getAutomaticPaymentInfo(MERCHANT_UID)).thenReturn(pgPayment);

        PaymentService.ExpiryPaymentDecision decision =
                paymentService.reconcileBeforeReservationExpiry(100L);

        assertThat(decision).isEqualTo(PaymentService.ExpiryPaymentDecision.PAID_RECOVERED);
        assertThat(payment.getStatus()).isEqualTo(Payment.PaymentStatus.PAID);
        assertThat(reservation.getDepositPaid()).isTrue();
    }

    @Test
    @DisplayName("만료 직전 PG 조회 실패는 fail-closed로 취소를 보류한다")
    void expiryRecheckFailureDefersCancellation() {
        Payment payment = readyPayment(5L, payableReservation(Reservation.ReservationStatus.PENDING));
        stubReadyPaymentForExpiry(payment);
        when(portoneService.getAutomaticPaymentInfo(MERCHANT_UID))
                .thenThrow(new IllegalStateException("temporary PG outage"));

        PaymentService.ExpiryPaymentDecision decision =
                paymentService.reconcileBeforeReservationExpiry(100L);

        assertThat(decision).isEqualTo(PaymentService.ExpiryPaymentDecision.UNCERTAIN);
        assertThat(payment.getStatus()).isEqualTo(Payment.PaymentStatus.READY);
        verify(reconciliationIssueService).recordIssue(
                "EXPIRY:5",
                kr.it.reserve.payment.entity.PaymentReconciliationIssue.IssueType.EXPIRY_RECHECK_FAILED,
                5L,
                100L,
                MERCHANT_UID,
                "IllegalStateException");
    }

    @Test
    @DisplayName("만료 직전 PG도 READY면 로컬 결제를 실패로 닫고 예약 취소를 허용한다")
    void expiryRecheckReadyAllowsCancellation() {
        Payment payment = readyPayment(6L, payableReservation(Reservation.ReservationStatus.PENDING));
        stubReadyPaymentForExpiry(payment);
        PortoneV2PaymentResponse pgPayment = mock(PortoneV2PaymentResponse.class);
        when(pgPayment.getStatus()).thenReturn("READY");
        when(portoneService.getAutomaticPaymentInfo(MERCHANT_UID)).thenReturn(pgPayment);

        PaymentService.ExpiryPaymentDecision decision =
                paymentService.reconcileBeforeReservationExpiry(100L);

        assertThat(decision).isEqualTo(PaymentService.ExpiryPaymentDecision.NOT_PAID);
        assertThat(payment.getStatus()).isEqualTo(Payment.PaymentStatus.FAILED);
    }

    private void stubReadyPaymentForExpiry(Payment payment) {
        when(paymentRepository.findReadyByReservationId(100L)).thenReturn(List.of(payment));
        when(paymentRepository.findAllByReservationIdForUpdate(100L)).thenReturn(List.of(payment));
        when(reservationRepository.findByIdForPaymentUpdate(100L)).thenReturn(Optional.of(payment.getReservation()));
        when(entityManager.contains(payment.getReservation())).thenReturn(true);
        when(entityManager.getLockMode(payment.getReservation())).thenReturn(LockModeType.PESSIMISTIC_WRITE);
    }

    @Test void expiryReleasesOnlyAnAuthoritativelyMissingPayment() {
        Payment payment = readyPayment(20L, payableReservation(Reservation.ReservationStatus.PENDING));
        stubReadyPaymentForExpiry(payment);
        when(portoneService.getAutomaticPaymentInfo(MERCHANT_UID)).thenThrow(PaymentException.notFound());
        assertThat(paymentService.reconcileBeforeReservationExpiry(100L))
                .isEqualTo(PaymentService.ExpiryPaymentDecision.NOT_PAID);
        assertThat(payment.getStatus()).isEqualTo(Payment.PaymentStatus.FAILED);
    }

    @Test void expiryKeepsMultipleUnresolvedPaymentsEvenWhenOneIsMissing() {
        Payment payment = readyPayment(21L, payableReservation(Reservation.ReservationStatus.PENDING));
        stubReadyPaymentForExpiry(payment);
        Payment other = Payment.builder().id(22L).status(Payment.PaymentStatus.REFUND_PENDING).build();
        when(paymentRepository.findAllByReservationIdForUpdate(100L)).thenReturn(List.of(payment, other));
        when(portoneService.getAutomaticPaymentInfo(MERCHANT_UID)).thenThrow(PaymentException.notFound());
        assertThat(paymentService.reconcileBeforeReservationExpiry(100L))
                .isEqualTo(PaymentService.ExpiryPaymentDecision.UNCERTAIN);
        assertThat(payment.getStatus()).isEqualTo(Payment.PaymentStatus.READY);
    }

    @Test void aLaterMissingResponseDoesNotEraseEarlierFinancialEvidence() {
        Payment payment = readyPayment(23L, payableReservation(Reservation.ReservationStatus.PENDING));
        stubReadyPaymentForExpiry(payment);
        when(reconciliationIssueService.hasFinancialConflict(100L)).thenReturn(true);
        when(portoneService.getAutomaticPaymentInfo(MERCHANT_UID)).thenThrow(PaymentException.notFound());
        assertThat(paymentService.reconcileBeforeReservationExpiry(100L))
                .isEqualTo(PaymentService.ExpiryPaymentDecision.UNCERTAIN);
        assertThat(payment.getStatus()).isEqualTo(Payment.PaymentStatus.READY);
        verify(reconciliationIssueService, org.mockito.Mockito.never()).resolveForPayment(any());
    }

    private Reservation payableReservation(Reservation.ReservationStatus status) {
        Store store = Store.builder()
                .autoApprovalEnabled(false)
                .build();
        return Reservation.builder()
                .id(100L)
                .member(Member.builder().id(200L).build())
                .status(status)
                .store(store)
                .depositPaid(false)
                .build();
    }

    private Payment readyPayment(Long id, Reservation reservation) {
        lenient().when(paymentRepository.findReservationIdByMerchantUid(MERCHANT_UID)).thenReturn(Optional.of(100L));
        lenient().when(reservationRepository.findByIdForPaymentUpdate(100L)).thenReturn(Optional.of(reservation));
        return Payment.builder()
                .id(id)
                .merchantUid(MERCHANT_UID)
                .amount(AMOUNT)
                .status(Payment.PaymentStatus.READY)
                .reservation(reservation)
                .build();
    }

    private PortoneV2PaymentResponse paidPgPayment() {
        try {
            return new ObjectMapper().readValue("""
                    {
                      "paymentId": "order-payment-recovery",
                      "status": "PAID",
                      "amount": {"total": 10000},
                      "channel": {"type":"LIVE","key":"channel-key-00000000-0000-4000-8000-000000000001"},
                      "method": {"type": "PaymentMethodCard"},
                      "pgTxId": "pg-tx-1"
                    }
                    """, PortoneV2PaymentResponse.class);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException(e);
        }
    }
}
