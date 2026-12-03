package kr.it.reserve.advertisement.service;

import kr.it.reserve.advertisement.dto.AdPaymentPrepareResponse.CheckoutTerms;
import kr.it.reserve.advertisement.entity.Advertisement;
import kr.it.reserve.global.error.AdvertisementException;
import lombok.RequiredArgsConstructor;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.time.Instant;
import java.time.LocalDate;
import java.util.Objects;

@Repository
@RequiredArgsConstructor
class AdPaymentOrderTerms {
    private static final String POLICY_VERSION = "ad-checkout-v1";
    private final JdbcTemplate jdbc;

    @Value("${reserve.ad-payment.checkout-terms-enabled:false}")
    private boolean enabled;

    boolean enabled() { return enabled; }

    CheckoutTerms quote(Advertisement ad) {
        return enabled ? new CheckoutTerms(POLICY_VERSION, ad.getAmount(), ad.getStartDate(), ad.getEndDate()) : null;
    }

    /** 원장의 광고 잠금 안에서 주문번호당 처음 확인한 조건만 저장한다. */
    void accept(String merchantUid, CheckoutTerms quote) {
        var existing = jdbc.query("""
                SELECT policy_version, amount, start_date, end_date
                FROM advertisement_payment_order_terms WHERE merchant_uid = ?
                """, (rs, row) -> new CheckoutTerms(rs.getString("policy_version"), rs.getInt("amount"),
                rs.getObject("start_date", LocalDate.class), rs.getObject("end_date", LocalDate.class)), merchantUid);
        if (!existing.isEmpty()) {
            if (!Objects.equals(existing.getFirst(), quote)) {
                throw new AdvertisementException("이 주문에서 이미 확인한 결제 조건이 달라요. 광고 내역을 확인해주세요.", HttpStatus.CONFLICT);
            }
            return;
        }
        jdbc.update("""
                INSERT INTO advertisement_payment_order_terms
                    (merchant_uid, policy_version, amount, start_date, end_date, accepted_epoch)
                VALUES (?, ?, ?, ?, ?, ?)
                """, merchantUid, quote.policyVersion(), quote.amount(), quote.startDate(), quote.endDate(), Instant.now().getEpochSecond());
    }
}
