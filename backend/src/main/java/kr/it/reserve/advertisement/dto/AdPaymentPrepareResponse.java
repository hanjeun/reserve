package kr.it.reserve.advertisement.dto;

import com.fasterxml.jackson.annotation.JsonInclude;
import lombok.Builder;
import lombok.Getter;

import java.time.LocalDate;

/** 광고 결제 준비 응답 — 프론트 IMP.request_pay에 필요한 값들 (예약금 결제와 동일한 패턴) */
@Getter
@Builder
public class AdPaymentPrepareResponse {
    private Long adId;
    private String merchantUid;
    private Integer amount;
    private String productName;
    private String buyerName;
    private String buyerEmail;
    private String buyerTel;
    private String storeId;   // PortOne V2 상점 ID (V1 의 impCode 를 대체)
    @JsonInclude(JsonInclude.Include.NON_NULL)
    private CheckoutTerms checkoutTerms;

    public record CheckoutTerms(String policyVersion, int amount, LocalDate startDate, LocalDate endDate) {}
    public record CheckoutAcceptance(String merchantUid, CheckoutTerms terms, boolean termsAccepted) {}
}
