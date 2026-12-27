package kr.it.reserve.notification.service;

import kr.it.reserve.global.outbox.OutboxHandlers;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import java.time.Clock;
import java.time.LocalDateTime;

@Slf4j
@Component
@RequiredArgsConstructor
public class ReservationNotificationDispatcher implements OutboxHandlers.Notification {
    private final ReservationNotificationService notifications;
    private Clock clock = Clock.systemUTC();

    @kr.it.reserve.global.scheduling.SharedSweep("reservation-notification")
    @Scheduled(fixedDelay = 5_000)
    public void dispatch() {
        var now = LocalDateTime.now(clock);
        for (Long id : notifications.due(now)) dispatchOne(id);
    }

    @Override
    public void dispatchOne(long id) {
        var now = LocalDateTime.now(clock);
        try {
            notifications.deliver(id, now);
        } catch (RuntimeException failure) {
            log.warn("Reservation notification delivery failed: id={}, errorType={}", id, failure.getClass().getSimpleName());
            notifications.defer(id, now);
        }
    }
}
