package kr.it.reserve.reservation.scheduler;

import lombok.extern.slf4j.Slf4j;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;
import org.springframework.core.env.Environment;

import javax.sql.DataSource;
import java.sql.SQLException;
import java.time.LocalDateTime;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.function.LongSupplier;

/** 로컬 시험에서 지정한 예약 한 건의 만료만 정해진 시간 동안 확인한다. */
@Slf4j
@Profile("local & !prod & !blue & !green")
@Configuration(proxyBeanMethods = false)
@ConditionalOnProperty(name = "reserve.preview.scoped-unpaid-expiry-enabled", havingValue = "true")
public class LocalUnpaidExpiryConfig {
    @Bean(destroyMethod = "shutdownNow")
    ScheduledExecutorService localUnpaidExpiryExecutor(ReservationExpiryProcessor expiry, DataSource source,
                                                       Environment environment) throws SQLException {
        if (environment.getProperty("reserve.scheduling.enabled", Boolean.class, true)
                || environment.getProperty("spring.datasource.hikari.read-only", Boolean.class, false)
                || !"127.0.0.1".equals(environment.getProperty("server.address"))) {
            throw new IllegalStateException("Unpaid preview expiry requires a writable loopback preview with scheduling off");
        }
        long reservationId = environment.getProperty("reserve.preview.unpaid-expiry-reservation-id", Long.class, 0L);
        int minutes = environment.getProperty("reserve.preview.unpaid-expiry-minutes", Integer.class, 0);
        if (reservationId <= 0 || minutes < 1 || minutes > 15) {
            throw new IllegalStateException("Unpaid preview expiry requires a positive reservation ID and 1 to 15 minutes");
        }
        try (var connection = source.getConnection()) {
            if (connection.isReadOnly()
                    || !connection.getMetaData().getURL().matches("jdbc:mysql://(127\\.0\\.0\\.1|localhost)(:[0-9]+)?/reserve(\\?.*)?")) {
                throw new IllegalStateException("Unpaid preview expiry requires the writable loopback reserve database");
            }
        }
        var executor = new ScheduledThreadPoolExecutor(1, task -> {
            var thread = new Thread(task, "preview-unpaid-expiry");
            thread.setDaemon(true);
            return thread;
        });
        executor.setExecuteExistingDelayedTasksAfterShutdownPolicy(false);
        scheduleOneReservation(executor, expiry, reservationId, minutes, System::nanoTime);
        log.info("Local unpaid expiry started for one reservation: timeLimitMinutes={}", minutes);
        return executor;
    }

    static void scheduleOneReservation(ScheduledExecutorService executor, ReservationExpiryProcessor expiry,
                                       long reservationId, int minutes, LongSupplier nanoTime) {
        long started = nanoTime.getAsLong();
        long limit = TimeUnit.MINUTES.toNanos(minutes);
        executor.schedule(executor::shutdown, minutes, TimeUnit.MINUTES);
        executor.scheduleWithFixedDelay(() -> {
            // 장시간 정지했다가 만료 신호보다 먼저 깨어나더라도 새 조회는 시작하지 않는다.
            if (nanoTime.getAsLong() - started >= limit) {
                executor.shutdown();
                return;
            }
            try {
                var result = expiry.expireIfDue(reservationId, LocalDateTime.now());
                if (result == ReservationExpiryProcessor.ExpiryResult.CANCELLED
                        || result == ReservationExpiryProcessor.ExpiryResult.PAYMENT_RECOVERED) {
                    executor.shutdown();
                }
            } catch (RuntimeException failure) {
                log.error("Local unpaid expiry failed: errorType={}", failure.getClass().getSimpleName());
            }
        }, 30, 30, TimeUnit.SECONDS);
    }
}
