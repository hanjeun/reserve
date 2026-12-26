package kr.it.reserve.reservation.dto;

import jakarta.validation.constraints.FutureOrPresent;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import lombok.AllArgsConstructor;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;

import java.time.LocalDate;
import java.time.LocalTime;

@Getter
@Setter
@NoArgsConstructor
@AllArgsConstructor
public class ReservationCreateRequest {
    
    @NotNull(message = "가게 ID는 필수예요.")
    private Long storeId;
    
    @NotNull(message = "예약 날짜는 필수예요.")
    @FutureOrPresent(message = "예약 날짜는 현재 이후여야 해요.")
    private LocalDate reservationDate;
    
    @NotNull(message = "예약 시간은 필수예요.")
    private LocalTime reservationTime;
    
    @NotNull(message = "예약 인원은 필수예요.")
    @Min(value = 1, message = "예약 인원은 최소 1명 이상이어야 해요.")
    private Integer guestCount;
    
    private String specialRequest;

    // 나중 결제 허용 여부 체크용 (true = 예약금 있어도 나중에 결제하겠다는 의사)
    private Boolean skipPayment;

    private String requestId;
    private String admissionTicket;
    @jakarta.validation.Valid
    private kr.it.reserve.reservation.service.ReservationConsentService.Proof legalConsent;
    private Boolean zeroDepositOnly;

    public ReservationCreateRequest(Long storeId, LocalDate date, LocalTime time, Integer guests, String specialRequest,
                                    Boolean skipPayment, String requestId, String admissionTicket,
                                    kr.it.reserve.reservation.service.ReservationConsentService.Proof legalConsent) {
        this(storeId, date, time, guests, specialRequest, skipPayment, requestId, admissionTicket, legalConsent, null);
    }

    public ReservationCreateRequest(Long storeId, LocalDate date, LocalTime time, Integer guests, String specialRequest, Boolean skipPayment, String requestId, String admissionTicket) {
        this(storeId, date, time, guests, specialRequest, skipPayment, requestId, admissionTicket, null);
    }

    public ReservationCreateRequest(Long storeId, LocalDate date, LocalTime time, Integer guests, String specialRequest, Boolean skipPayment) {
        this(storeId, date, time, guests, specialRequest, skipPayment, null, null);
    }
}
