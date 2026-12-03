package kr.it.reserve.payment.dto;

import kr.it.reserve.payment.entity.Payment.PaymentStatus;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;

public record ReservationPaymentReceipt(String merchantUid, String reservationCode, String storeName,
                                        LocalDate reservationDate, LocalTime reservationTime, LocalDateTime paidAt,
                                        PaymentStatus status, int amount, int refundedAmount, String payMethod, String channelType) {}
