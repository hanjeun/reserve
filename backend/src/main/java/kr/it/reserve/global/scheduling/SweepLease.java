package kr.it.reserve.global.scheduling;

import jakarta.annotation.PostConstruct;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import java.util.function.LongSupplier;

@Slf4j
@RequiredArgsConstructor
final class SweepLease implements AutoCloseable {
    private static final long MAX_BOUNDARY_WAIT_MICROS = TimeUnit.MILLISECONDS.toMicros(100);
    private final JdbcTemplate jdbc;
    private final ScheduledExecutorService renewal = Executors.newSingleThreadScheduledExecutor(
            Thread.ofPlatform().name("sweep-lease-renewal").daemon(true).factory());

    @PostConstruct
    void verify() {
        String key = jdbc.queryForObject("""
                SELECT GROUP_CONCAT(s.column_name ORDER BY s.seq_in_index)
                  FROM information_schema.statistics s JOIN information_schema.tables t
                    ON t.table_schema = s.table_schema AND t.table_name = s.table_name
                 WHERE s.table_schema = DATABASE() AND s.table_name = 'scheduled_job_lease'
                   AND s.index_name = 'PRIMARY' AND t.engine = 'InnoDB'
                """, String.class);
        if (!"job_name".equalsIgnoreCase(key)) throw new IllegalStateException("Missing InnoDB scheduler lease key");
        jdbc.queryForList("SELECT owner_token, available_at FROM scheduled_job_lease WHERE 1 = 0");
    }

    @FunctionalInterface
    interface Work {
        void run() throws Throwable;
    }

    void execute(String job, long delayMs, Work work) throws Throwable {
        execute(job, () -> delayMs, work);
    }

    void execute(String job, LongSupplier delayMs, Work work) throws Throwable {
        if (TransactionSynchronizationManager.isActualTransactionActive()) {
            throw new IllegalStateException("A scheduler lease must precede the job transaction");
        }
        String token = UUID.randomUUID().toString();
        if (!acquireWhenDue(job, token)) return;
        ScheduledFuture<?> heartbeat = null;
        boolean completed = false;
        try {
            heartbeat = renewal.scheduleWithFixedDelay(() -> extend(job, token), 25, 25, TimeUnit.SECONDS);
            work.run();
            completed = true;
        } finally {
            if (heartbeat != null) heartbeat.cancel(false);
            try {
                // 실패를 정상 완료로 기록하면 다음 작업자도 한 주기 동안 재시도할 수 없어요.
                release(job, token, completed ? delayMs.getAsLong() : 0);
            } catch (RuntimeException error) {
                log.error("Scheduler lease release failed: job={}, type={}", job, error.getClass().getSimpleName());
            }
        }
    }

    private boolean acquireWhenDue(String job, String token) throws InterruptedException {
        if (acquire(job, token)) return true;
        // 스케줄러가 DB보다 조금 일찍 깬 경우에만 기다려요. 실행 중인 소유자의 기한은 건드리지 않아요.
        Long remaining = jdbc.queryForObject("""
                SELECT MIN(TIMESTAMPDIFF(MICROSECOND, UTC_TIMESTAMP(6), available_at))
                FROM scheduled_job_lease WHERE job_name = ? AND owner_token IS NULL
                """, Long.class, job);
        if (remaining == null || remaining > MAX_BOUNDARY_WAIT_MICROS) return false;
        if (remaining > 0) {
            try {
                TimeUnit.MICROSECONDS.sleep(remaining);
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
                throw interrupted;
            }
        }
        return acquire(job, token);
    }

    boolean acquire(String job, String token) {
        // MySQL은 단일 행의 대입을 왼쪽부터 평가해요. 만료한 소유자만 바꾸고 새 소유자의 기한을 설정해요.
        jdbc.update("""
                INSERT INTO scheduled_job_lease (job_name, owner_token, available_at)
                VALUES (?, ?, TIMESTAMPADD(SECOND, 90, UTC_TIMESTAMP(6)))
                ON DUPLICATE KEY UPDATE
                  owner_token = IF(available_at <= UTC_TIMESTAMP(6), ?, owner_token),
                  available_at = IF(owner_token = ?, TIMESTAMPADD(SECOND, 90, UTC_TIMESTAMP(6)), available_at)
                """, job, token, token, token);
        return Boolean.TRUE.equals(jdbc.queryForObject("""
                SELECT COUNT(*) > 0 FROM scheduled_job_lease
                WHERE job_name = ? AND owner_token = ? AND available_at > UTC_TIMESTAMP(6)
                """, Boolean.class, job, token));
    }

    private void extend(String job, String token) {
        try {
            int changed = jdbc.update("""
                    UPDATE scheduled_job_lease SET available_at = TIMESTAMPADD(SECOND, 90, UTC_TIMESTAMP(6))
                    WHERE job_name = ? AND owner_token = ? AND available_at > UTC_TIMESTAMP(6)
                    """, job, token);
            if (changed != 1) log.error("Scheduler lease expired: job={}", job);
        } catch (RuntimeException error) {
            log.error("Scheduler lease renewal failed: job={}, type={}", job, error.getClass().getSimpleName());
        }
    }

    void release(String job, String token, long delayMs) {
        jdbc.update("""
                UPDATE scheduled_job_lease SET owner_token = NULL,
                    available_at = TIMESTAMPADD(MICROSECOND, ?, UTC_TIMESTAMP(6))
                WHERE job_name = ? AND owner_token = ? AND available_at > UTC_TIMESTAMP(6)
                """, Math.multiplyExact(delayMs, 1000L), job, token);
    }

    @Override public void close() { renewal.shutdownNow(); }
}
