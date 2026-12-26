package kr.it.reserve.reservation.dto;

public record ReservationCancellationResult(PaymentOutcome paymentOutcome) {
    public enum PaymentOutcome { SETTLED, REFUND_PENDING, REFUNDED, UNCONFIRMED, REVIEW_REQUIRED }
}
