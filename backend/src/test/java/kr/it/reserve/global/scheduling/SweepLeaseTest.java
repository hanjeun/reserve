package kr.it.reserve.global.scheduling;

import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.scheduling.annotation.Scheduled;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.contains;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

class SweepLeaseTest {
    private static final long DELAY = TimeUnit.HOURS.toMillis(1);
    private final JdbcTemplate jdbc = mock(JdbcTemplate.class);
    private final SweepLease.Work work = mock(SweepLease.Work.class);

    @Test void minuteCronReservesOnlyTheTimeUntilTheNextTickAfterWorkCompletes() throws Throwable {
        ownership(true, false);
        Clock clock = mock(Clock.class);
        when(clock.instant()).thenReturn(Instant.parse("2026-01-01T00:00:45.250Z"));
        var env = new MockEnvironment().withProperty("job.cron", "0 * * * * *");
        var delay = SharedSweepConfiguration.delayMillis(schedule("cron"), env, clock, System::nanoTime);
        try (var lease = new SweepLease(jdbc)) {
            lease.execute("probe", delay, () -> verify(clock, never()).instant());
        }
        verify(jdbc).update(contains("owner_token = NULL"), eq(14_750_000L), eq("probe"), anyString());
    }

    @Test void cronHonoursTheScheduledZoneAndKeepsTheExistingLimitForDistantTicks() throws Exception {
        Clock clock = Clock.fixed(Instant.parse("2026-01-01T00:16:57.999999Z"), ZoneOffset.UTC);
        var env = new MockEnvironment().withProperty("job.cron", "0 17 9 * * *");
        var schedule = schedule("cron");
        assertThat(SharedSweepConfiguration.delayMillis(schedule, env, clock, System::nanoTime).getAsLong()).isEqualTo(2_001L);
        env.setProperty("job.cron", "0 0 4 * * *");
        assertThat(SharedSweepConfiguration.delayMillis(schedule, env, clock, System::nanoTime).getAsLong()).isEqualTo(60_000L);
    }

    @Test void fixedRateCountsElapsedTimeButFixedDelayStartsAtCompletion() throws Exception {
        var elapsed = new AtomicLong();
        var env = new MockEnvironment().withProperty("job.rate", "60");
        var rate = SharedSweepConfiguration.delayMillis(schedule("rate"), env, Clock.systemUTC(), elapsed::get);
        var delay = SharedSweepConfiguration.delayMillis(schedule("delay"), env, Clock.systemUTC(), elapsed::get);
        elapsed.set(TimeUnit.SECONDS.toNanos(35));
        assertThat(rate.getAsLong()).isEqualTo(25_000L);
        assertThat(delay.getAsLong()).isEqualTo(60_000L);
        elapsed.set(TimeUnit.SECONDS.toNanos(75));
        assertThat(rate.getAsLong()).isZero();
    }

    @Scheduled(cron = "${job.cron}", zone = "Asia/Seoul") private void cron() {}
    @Scheduled(fixedRateString = "${job.rate}", timeUnit = TimeUnit.SECONDS) private void rate() {}
    @Scheduled(fixedDelay = 1, timeUnit = TimeUnit.MINUTES) private void delay() {}

    private static Scheduled schedule(String method) throws NoSuchMethodException {
        return SweepLeaseTest.class.getDeclaredMethod(method).getAnnotation(Scheduled.class);
    }

    @Test void aSlightlyEarlyTriggerWaitsForDatabaseTimeAndReacquiresBeforeRunning() throws Throwable {
        ownership(false, true);
        remaining(1L);
        try (var lease = new SweepLease(jdbc)) {
            lease.execute("probe", DELAY, work);
        }
        verify(jdbc, times(2)).update(contains("INSERT INTO scheduled_job_lease"), eq("probe"), anyString(), anyString(), anyString());
        verify(work).run();
        verify(jdbc).update(contains("owner_token = NULL"), eq(TimeUnit.MILLISECONDS.toMicros(DELAY)), eq("probe"), anyString());
    }

    @Test void doesNotRunIfAnotherWorkerWinsAtTheBoundary() throws Throwable {
        ownership(false, false);
        remaining(-1L);
        try (var lease = new SweepLease(jdbc)) {
            lease.execute("probe", DELAY, work);
        }
        verifyNoInteractions(work);
        verify(jdbc, never()).update(contains("owner_token = NULL"), anyLong(), anyString(), anyString());
    }

    @Test void skipsAnActiveOwnerOrLongDelayWithoutBlockingTheScheduler() throws Throwable {
        ownership(false, false);
        when(jdbc.queryForObject(contains("owner_token IS NULL"), eq(Long.class), eq("probe")))
                .thenReturn(null, TimeUnit.SECONDS.toMicros(1));
        try (var lease = new SweepLease(jdbc)) {
            lease.execute("probe", DELAY, work);
            lease.execute("probe", DELAY, work);
        }
        verify(jdbc, times(2)).update(contains("INSERT INTO scheduled_job_lease"), eq("probe"), anyString(), anyString(), anyString());
        verifyNoInteractions(work);
    }

    @Test void failureKeepsTheOriginalErrorAndDoesNotReserveTheSuccessDelay() throws Throwable {
        ownership(true, false);
        var failure = new IllegalStateException("synthetic failure");
        doThrow(failure).when(work).run();
        try (var lease = new SweepLease(jdbc)) {
            assertThatThrownBy(() -> lease.execute("probe", DELAY, work)).isSameAs(failure);
        }
        verify(jdbc).update(contains("owner_token = NULL"), eq(0L), eq("probe"), anyString());
    }

    private void ownership(boolean first, boolean second) {
        when(jdbc.queryForObject(contains("SELECT COUNT"), eq(Boolean.class), eq("probe"), anyString()))
                .thenReturn(first, second);
    }

    private void remaining(long micros) {
        when(jdbc.queryForObject(contains("TIMESTAMPDIFF(MICROSECOND, UTC_TIMESTAMP(6)"), eq(Long.class), eq("probe")))
                .thenReturn(micros);
    }
}
