package kr.it.reserve.config.qrlogin;

import com.fasterxml.jackson.databind.ObjectMapper;
import kr.it.reserve.global.error.AuthException;
import kr.it.reserve.global.redis.RedisNamespace;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.beans.factory.support.StaticListableBeanFactory;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.http.HttpStatus;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;

class QrLoginRequestsTest {
    @ParameterizedTest
    @CsvSource({
            "false, true, PRODUCTION",
            "true, false, PRODUCTION",
            "true, true, LOCAL",
            "true, true,"
    })
    void disabledOrIncompleteConfigurationNeverFallsBackToLocalApproval(
            boolean enabled, boolean hasRedis, RedisNamespace namespace) {
        var redis = mock(StringRedisTemplate.class);
        var beans = new StaticListableBeanFactory();
        if (hasRedis) beans.addBean("redis", redis);
        if (namespace != null) beans.addBean("namespace", namespace);
        var requests = new QrLoginRequests(new ObjectMapper(), beans.getBeanProvider(StringRedisTemplate.class),
                beans.getBeanProvider(RedisNamespace.class), "prod", enabled);
        var pending = new QrLoginRequests.Request("synthetic", "000000", 120_000L, false, null);
        var approved = pending.approvedBy(new QrLoginRequests.Approval(1L, "synthetic-session", 0));

        assertThat(requests.enabled()).isFalse();
        assertThat(requests.local()).isFalse();
        assertUnavailable(() -> requests.create("request", pending, 0));
        assertUnavailable(() -> requests.current("request", 0));
        assertUnavailable(() -> requests.replace("request", pending, approved, 0));
        assertUnavailable(() -> requests.replace("request", approved, null, 0));
        verifyNoInteractions(redis);
    }

    private static void assertUnavailable(Runnable action) {
        assertThatThrownBy(action::run).isInstanceOfSatisfying(AuthException.class, failure ->
                assertThat(failure.getStatus()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE));
    }
}
