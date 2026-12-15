package kr.it.reserve.member.service;

import lombok.extern.slf4j.Slf4j;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;
import org.springframework.core.env.Environment;

import javax.sql.DataSource;
import java.sql.SQLException;
import java.time.Instant;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

@Slf4j
@Configuration(proxyBeanMethods = false)
@Profile("local & !prod & !blue & !green")
@ConditionalOnProperty(name = "reserve.business-plan.mock-renewal-enabled", havingValue = "true")
class LocalPlanRenewalConfig {
    @Bean(destroyMethod = "shutdownNow")
    ScheduledExecutorService localPlanRenewalExecutor(MemberPlanService plans, DataSource source,
                                                      Environment environment) throws SQLException {
        long memberId = environment.getProperty("reserve.business-plan.test-member-id", Long.class, 0L);
        if (memberId <= 0 || !"127.0.0.1".equals(environment.getProperty("server.address"))
                || environment.getProperty("reserve.scheduling.enabled", Boolean.class, true)
                || environment.getProperty("spring.datasource.hikari.read-only", Boolean.class, false)
                || !environment.getProperty("reserve.business-plan.test-card-channel-key", "").isBlank()) {
            throw new IllegalStateException("Mock plan renewal requires an isolated preview without a card channel");
        }
        try (var connection = source.getConnection()) {
            if (connection.isReadOnly()
                    || !connection.getMetaData().getURL().matches("jdbc:mysql://(127\\.0\\.0\\.1|localhost)(:[0-9]+)?/reserve(\\?.*)?")) {
                throw new IllegalStateException("Mock plan renewal requires a writable loopback preview database");
            }
        }
        var executor = new ScheduledThreadPoolExecutor(1, Thread.ofPlatform().daemon().name("preview-plan-renewal").factory());
        executor.scheduleWithFixedDelay(() -> {
            try {
                plans.renewDueTestOrder(memberId, Instant.now());
            } catch (RuntimeException failure) {
                log.warn("Mock plan renewal failed; will retry on the next check: {}", failure.getClass().getSimpleName());
            }
        }, 10, 60, TimeUnit.SECONDS);
        return executor;
    }
}
