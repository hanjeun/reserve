package kr.it.reserve.config.qrlogin;

import com.fasterxml.jackson.databind.ObjectMapper;
import kr.it.reserve.global.redis.RedisNamespace;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.support.StaticListableBeanFactory;
import org.springframework.data.redis.connection.RedisStandaloneConfiguration;
import org.springframework.data.redis.connection.lettuce.LettuceConnectionFactory;
import org.springframework.data.redis.core.StringRedisTemplate;

import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;

@EnabledIfEnvironmentVariable(named = "RESERVE_TEST_QR_REDIS", matches = "1")
class QrLoginRedisTest {
    @Test
    void separateServersShareOnlyOneApprovalAndExchangeWithoutExtendingTheDeadline() throws Exception {
        int port = Integer.parseInt(System.getenv("RESERVE_TEST_STREAMS_PORT"));
        assertThat(port).isBetween(1, 65535).isNotEqualTo(6379);
        String password = System.getenv("RESERVE_TEST_QR_PASSWORD");
        assertThat(password != null && !password.isBlank()).isTrue();
        var config = new RedisStandaloneConfiguration("127.0.0.1", port);
        config.setPassword(password);
        var factory = new LettuceConnectionFactory(config);
        factory.afterPropertiesSet();
        try {
            var redis = new StringRedisTemplate(factory);
            var beans = new StaticListableBeanFactory();
            beans.addBean("redis", redis);
            beans.addBean("namespace", RedisNamespace.PRODUCTION);
            var browser = server(beans);
            var phone = server(beans);
            assertThat(browser.enabled()).isTrue();
            assertThat(browser.local()).isFalse();
            String id = UUID.randomUUID().toString();
            String key = RedisNamespace.PRODUCTION.prefix() + "auth:qr:" + id;
            long now = System.currentTimeMillis();
            var pending = new QrLoginRequests.Request("fixture", "012345", now + 120_000L, true, null);
            assertThat(browser.create(id, pending, now)).isTrue();
            assertThat(phone.create(id, pending, now)).isFalse();
            assertThat(phone.current(id, now)).isEqualTo(pending);
            assertThat(phone.current(id, pending.expiresAt())).isNull();
            var approved = pending.approvedBy(new QrLoginRequests.Approval(3, "fixture", 1));
            assertThat(phone.replace(id, pending, approved, pending.expiresAt())).isFalse();
            assertThat(redis.expire(key, 60, TimeUnit.SECONDS)).isTrue();
            var ttl = redis.getExpire(key, TimeUnit.MILLISECONDS);
            assertThat(phone.replace(id, pending, approved, now)).isTrue();
            assertThat(phone.replace(id, pending, approved, now)).isFalse();
            assertThat(redis.getExpire(key, TimeUnit.MILLISECONDS)).isPositive().isLessThanOrEqualTo(ttl);
            assertThat(browser.current(id, pending.expiresAt())).isEqualTo(approved);
            assertThat(browser.current(id, approved.validUntil())).isNull();
            try (var pool = Executors.newFixedThreadPool(2)) {
                var first = pool.submit(() -> browser.replace(id, approved, null, now));
                var second = pool.submit(() -> phone.replace(id, approved, null, now));
                assertThat(first.get(8, TimeUnit.SECONDS)).isNotEqualTo(second.get(8, TimeUnit.SECONDS));
            }
            assertThat(browser.current(id, now)).isNull();
            assertThat(redis.hasKey(key)).isFalse();
        } finally {
            factory.destroy();
        }
    }

    private QrLoginRequests server(StaticListableBeanFactory beans) {
        return new QrLoginRequests(new ObjectMapper(), beans.getBeanProvider(StringRedisTemplate.class),
                beans.getBeanProvider(RedisNamespace.class), "prod", true);
    }
}
