package kr.it.reserve.payment.service;

import kr.it.reserve.payment.dto.PortoneV2PaymentResponse;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;

/** 예약금과 광고에서 최초 승인을 반영할 때만 사용해요. 기존 결제의 조회·환불과 프로 TEST는 별도 경로예요. */
@Component
public final class CheckoutChannelPolicy {
    private static final Pattern ENTRY = Pattern.compile(
            "(CARD|KAKAOPAY|NAVERPAY|TOSSPAY|SAMSUNGPAY|APPLEPAY)=channel-key-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}");
    private final Set<String> verified;

    public CheckoutChannelPolicy(@Value("${portone.live-checkout-methods:}") String methods) {
        var entries = new HashSet<String>();
        if (!methods.isEmpty()) {
            for (String entry : methods.split(",", -1)) {
                if (!ENTRY.matcher(entry).matches() || !entries.add(entry)) {
                    throw new IllegalArgumentException("Invalid live checkout configuration");
                }
            }
        }
        verified = Set.copyOf(entries);
    }

    public boolean allows(PortoneV2PaymentResponse payment) {
        // 실연동 전에는 기존 채널을 유지해요. 전환 후에는 PG가 확인한 채널과 수단을 한 쌍으로 검증해요.
        if (verified.isEmpty()) return true;
        var channel = payment.getChannel();
        if (channel == null || !"LIVE".equals(channel.getType()) || channel.getKey() == null) return false;
        String brand;
        if ("PaymentMethodCard".equals(payment.getPayMethod())) {
            brand = "CARD";
        } else if ("PaymentMethodEasyPay".equals(payment.getPayMethod()) && payment.getPgProvider() != null) {
            brand = payment.getPgProvider().replace("_", "").toUpperCase(Locale.ROOT);
            if ("CARD".equals(brand)) return false;
        } else {
            return false;
        }
        return verified.contains(brand + "=" + channel.getKey());
    }
}
