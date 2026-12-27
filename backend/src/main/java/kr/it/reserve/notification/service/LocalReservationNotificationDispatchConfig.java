package kr.it.reserve.notification.service;

import lombok.extern.slf4j.Slf4j;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;
import org.springframework.core.env.Environment;

import javax.sql.DataSource;
import java.sql.SQLException;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

/** 다른 자동 작업이 꺼진 루프백 프리뷰에서 예약 알림 전달만 실행한다. */
@Slf4j
@Profile("local & !prod & !blue & !green")
@Configuration(proxyBeanMethods = false)
@ConditionalOnProperty(name = "reserve.preview.reservation-notifications-enabled", havingValue = "true")
public class LocalReservationNotificationDispatchConfig {
    @Bean(destroyMethod = "shutdownNow")
    ScheduledExecutorService localReservationNotificationExecutor(ReservationNotificationDispatcher dispatcher,
                                                                   DataSource source, Environment environment) throws SQLException {
        if (environment.getProperty("reserve.scheduling.enabled", Boolean.class, true)
                || !"127.0.0.1".equals(environment.getProperty("server.address"))) {
            throw new IllegalStateException("Local notification dispatch requires isolated loopback scheduling");
        }
        try (var connection = source.getConnection()) {
            if (!connection.getMetaData().getURL().matches("jdbc:mysql://(127\\.0\\.0\\.1|localhost)(:[0-9]+)?/reserve(\\?.*)?")) {
                throw new IllegalStateException("Local notification dispatch requires the loopback reserve database");
            }
        }
        var executor = Executors.newSingleThreadScheduledExecutor(task -> {
            var thread = new Thread(task, "preview-reservation-notifications");
            thread.setDaemon(true);
            return thread;
        });
        executor.scheduleWithFixedDelay(() -> {
            try { dispatcher.dispatch(); }
            catch (RuntimeException failure) {
                log.warn("Local reservation notification dispatch failed: errorType={}", failure.getClass().getSimpleName());
            }
        }, 5, 5, TimeUnit.SECONDS);
        return executor;
    }
}
