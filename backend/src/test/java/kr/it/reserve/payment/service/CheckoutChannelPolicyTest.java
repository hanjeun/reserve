package kr.it.reserve.payment.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import kr.it.reserve.payment.dto.PortoneV2PaymentResponse;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class CheckoutChannelPolicyTest {
    private static final String KEY = "channel-key-00000000-0000-4000-8000-000000000001";
    private static final String OTHER = "channel-key-00000000-0000-4000-8000-000000000002";
    private final ObjectMapper mapper = new ObjectMapper();

    @ParameterizedTest
    @ValueSource(strings = {"KAKAO_PAY", "NAVERPAY", "TOSS_PAY", "SAMSUNG_PAY", "APPLE_PAY"})
    void pairsTheVerifiedBrandWithItsOwnLiveChannel(String provider) throws Exception {
        var policy = new CheckoutChannelPolicy(provider.replace("_", "") + "=" + KEY + ",CARD=" + OTHER);
        String receipt = """
                {"channel":{"type":"LIVE","key":"%s"},"method":{"type":"PaymentMethodEasyPay","provider":"%s"}}
                """.formatted(KEY, provider);
        assertThat(policy.allows(read(receipt))).isTrue();
        assertThat(policy.allows(read(receipt.replace("LIVE", "TEST")))).isFalse();
        assertThat(policy.allows(read(receipt.replace(KEY, OTHER)))).isFalse();
        assertThat(policy.allows(read(receipt.replace(provider, "CARD")))).isFalse();
        assertThat(policy.allows(read(receipt.replace("PaymentMethodEasyPay", "PaymentMethodCard")))).isFalse();
        assertThat(policy.allows(read(receipt.replace("PaymentMethodEasyPay", "PaymentMethodTransfer")))).isFalse();
    }

    @Test void activePolicyRequiresProofAndRejectsInvalidConfiguration() throws Exception {
        assertThat(new CheckoutChannelPolicy("").allows(read("{}"))).isTrue();
        assertThat(new CheckoutChannelPolicy("CARD=" + KEY).allows(read("{}"))).isFalse();
        for (String entry : new String[]{" ", "CARD=", "CARD=" + KEY + ",", "PAYPAL=" + KEY, "CARD=" + KEY + ",CARD=" + KEY}) {
            assertThatThrownBy(() -> new CheckoutChannelPolicy(entry))
                    .isInstanceOf(IllegalArgumentException.class).hasMessageNotContaining(KEY);
        }
    }

    private PortoneV2PaymentResponse read(String json) throws Exception {
        return mapper.readValue(json, PortoneV2PaymentResponse.class);
    }
}
