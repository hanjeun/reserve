package kr.it.reserve.member.recovery;

import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnExpression;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;

import javax.sql.DataSource;
import java.sql.SQLException;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

@Slf4j
@Profile("local & !prod & !blue & !green")
@Configuration(proxyBeanMethods = false)
@ConditionalOnExpression("!${reserve.scheduling.enabled:true} && !${spring.datasource.hikari.read-only:false}"
        + " && (${reserve.withdrawal-recovery.enabled:false} || ${reserve.withdrawal-recovery.retention-enabled:false})")
class LocalWithdrawalRecoveryRetention {
    @Bean(defaultCandidate = false, destroyMethod = "shutdownNow")
    ScheduledExecutorService localWithdrawalRecoveryExecutor(
            WithdrawalRecoveryService recovery, DataSource source, @Value("${server.address:}") String address,
            @Value("${reserve.withdrawal-recovery.purge-interval-ms:60000}") long delay) throws SQLException {
        if (!"127.0.0.1".equals(address)) {
            throw new IllegalStateException("Local withdrawal recovery retention requires a loopback preview");
        }
        try (var connection = source.getConnection()) {
            if (connection.isReadOnly()
                    || !connection.getMetaData().getURL().matches("jdbc:mysql://(127\\.0\\.0\\.1|localhost)(:[0-9]+)?/reserve(\\?.*)?")) {
                throw new IllegalStateException("Local withdrawal recovery retention requires the writable loopback reserve database");
            }
        }
        var executor = Executors.newSingleThreadScheduledExecutor(task -> {
            var thread = new Thread(task, "preview-withdrawal-recovery");
            thread.setDaemon(true);
            return thread;
        });
        executor.scheduleWithFixedDelay(() -> {
            try {
                recovery.purgeExpired();
            } catch (RuntimeException failure) {
                log.warn("Local withdrawal recovery retention failed: errorType={}", failure.getClass().getSimpleName());
            }
        }, delay, delay, TimeUnit.MILLISECONDS);
        return executor;
    }
}
