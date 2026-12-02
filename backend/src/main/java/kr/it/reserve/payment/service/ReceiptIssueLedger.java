package kr.it.reserve.payment.service;

import jakarta.annotation.PostConstruct;
import kr.it.reserve.payment.dto.ReservationPaymentReceipt;
import kr.it.reserve.payment.entity.Payment.PaymentStatus;
import lombok.RequiredArgsConstructor;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.time.LocalDateTime;
import java.util.Optional;
import java.util.UUID;

@Repository
@RequiredArgsConstructor
@ConditionalOnProperty(name = "reserve.receipt-verification.enabled", havingValue = "true")
class ReceiptIssueLedger {
    record Issue(UUID id, LocalDateTime issuedAt, PaymentStatus status, int amount, int refundedAmount, String channel) {}

    private final JdbcTemplate jdbc;

    @PostConstruct
    void validateSchema() {
        jdbc.queryForList("""
                SELECT issue_id, issued_at, payment_status, amount, refunded_amount, channel_type
                FROM reservation_receipt_issue WHERE 1=0
                """);
    }

    void record(UUID id, LocalDateTime issuedAt, ReservationPaymentReceipt receipt) {
        String channel = receipt.channelType();
        jdbc.update("""
                INSERT INTO reservation_receipt_issue
                (issue_id, issued_at, payment_status, amount, refunded_amount, channel_type)
                VALUES (?, ?, ?, ?, ?, ?)
                """, id.toString(), issuedAt, receipt.status().name(), receipt.amount(),
                receipt.refundedAmount(), "LIVE".equals(channel) || "TEST".equals(channel) ? channel : null);
    }

    Optional<Issue> find(UUID id) {
        return jdbc.query("""
                SELECT issued_at, payment_status, amount, refunded_amount, channel_type
                FROM reservation_receipt_issue WHERE issue_id=?
                """, (rs, index) -> new Issue(id, rs.getObject("issued_at", LocalDateTime.class),
                PaymentStatus.valueOf(rs.getString("payment_status")), rs.getInt("amount"),
                rs.getInt("refunded_amount"), rs.getString("channel_type")), id.toString()).stream().findFirst();
    }
}
