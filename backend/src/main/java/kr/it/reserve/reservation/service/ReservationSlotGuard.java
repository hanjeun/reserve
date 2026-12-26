package kr.it.reserve.reservation.service;

import jakarta.annotation.PostConstruct;
import kr.it.reserve.global.common.ServiceTime;
import lombok.RequiredArgsConstructor;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.sql.init.dependency.DependsOnDatabaseInitialization;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import java.time.LocalDate;
import java.time.LocalTime;

@Component
@RequiredArgsConstructor
@DependsOnDatabaseInitialization
@ConditionalOnProperty(name = "reserve.reservation.slot-lock-enabled", havingValue = "true")
class ReservationSlotGuard {
    private final JdbcTemplate jdbc;

    @PostConstruct
    void verify() {
        String key = jdbc.queryForObject("""
                SELECT GROUP_CONCAT(s.column_name ORDER BY s.seq_in_index)
                  FROM information_schema.statistics s JOIN information_schema.tables t
                    ON t.table_schema = s.table_schema AND t.table_name = s.table_name
                 WHERE s.table_schema = DATABASE() AND s.table_name = 'reservation_slot_guard'
                   AND s.index_name = 'PRIMARY' AND t.engine = 'InnoDB'
                """, String.class);
        if (!"store_id,booking_date,booking_time".equalsIgnoreCase(key)) {
            throw new IllegalStateException("Missing InnoDB reservation slot primary key");
        }
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public void lock(long storeId, LocalDate date, LocalTime time) {
        if (!Integer.valueOf(Isolation.READ_COMMITTED.value()).equals(TransactionSynchronizationManager.getCurrentTransactionIsolationLevel())) {
            throw new IllegalStateException("Reservation capacity requires READ COMMITTED");
        }
        // 아직 예약이 없는 시각도 같은 기본 키로 직렬화해요. 정원은 잠금 뒤 원장에서 다시 계산해요.
        jdbc.update("""
                INSERT INTO reservation_slot_guard (store_id, booking_date, booking_time) VALUES (?, ?, ?)
                ON DUPLICATE KEY UPDATE store_id = store_id
                """, storeId, date, time);
    }

    @kr.it.reserve.global.scheduling.SharedSweep("reservation-slot-retention")
    @Scheduled(cron = "0 17 * * * *", zone = "Asia/Seoul")
    public void discardElapsedKeys() {
        jdbc.update("DELETE FROM reservation_slot_guard WHERE booking_date < ? ORDER BY booking_date LIMIT 2000",
                ServiceTime.today().minusDays(1));
    }
}
