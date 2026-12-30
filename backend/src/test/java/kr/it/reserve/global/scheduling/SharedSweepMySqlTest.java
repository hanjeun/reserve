package kr.it.reserve.global.scheduling;

import kr.it.reserve.notification.service.ReservationNotificationDispatcher;
import kr.it.reserve.testsupport.IsolatedMySql;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.aop.support.AopUtils;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import java.util.UUID;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@SpringBootTest(properties = {
        "reserve.scheduling.enabled=false", "reserve.scheduling.shared-leases-enabled=true",
        "spring.sql.init.mode=always", "spring.sql.init.schema-locations=classpath:db/manual/scheduled-job-lease.sql"
})
@DirtiesContext
@Import(SharedSweepMySqlTest.Fixture.class)
@EnabledIfEnvironmentVariable(named = "RESERVE_CAPACITY_MYSQL_TEST", matches = "1")
class SharedSweepMySqlTest {
    @Autowired JdbcTemplate jdbc;
    @Autowired Probe probe;
    @Autowired SweepLease leases;
    @Autowired ReservationNotificationDispatcher notifications;

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        IsolatedMySql.capacityDatabase(registry, IsolatedMySql.Schema.CAPACITY);
    }

    @TestConfiguration(proxyBeanMethods = false)
    static class Fixture {
        @Bean Probe probe() { return new Probe(); }
    }

    static class Probe {
        private final AtomicInteger calls = new AtomicInteger();

        @SharedSweep("synthetic-probe")
        @Scheduled(fixedDelayString = "${reserve.synthetic.delay:60000}")
        @Transactional
        public void run() {
            assertThat(TransactionSynchronizationManager.isActualTransactionActive()).isTrue();
            calls.incrementAndGet();
        }

        int count() { return calls.get(); }
    }

    @Test void simultaneousWorkersEnterOnceWithTransactionAdviceInsideTheLease() throws Exception {
        IsolatedMySql.verifyVersion(jdbc, "8.0.45");
        assertThat(AopUtils.isAopProxy(notifications)).isTrue();
        var start = new CyclicBarrier(8);
        try (var pool = Executors.newFixedThreadPool(8)) {
            var contenders = java.util.stream.IntStream.range(0, 8).mapToObj(n -> pool.submit(() -> {
                start.await(10, TimeUnit.SECONDS);
                probe.run();
                return n;
            })).toList();
            for (var worker : contenders) worker.get(20, TimeUnit.SECONDS);
        }
        assertThat(probe.count()).isOne();
        probe.run();
        assertThat(probe.count()).isOne();
        expire("synthetic-probe");
        probe.run();
        assertThat(probe.count()).isEqualTo(2);
    }

    @Test void staleProcessCannotReleaseAnotherWorkersLease() {
        String first = UUID.randomUUID().toString();
        String second = UUID.randomUUID().toString();
        try (var other = new SweepLease(jdbc)) {
            assertThat(leases.acquire("handoff", first)).isTrue();
            assertThat(other.acquire("handoff", second)).isFalse();
            expire("handoff");
            assertThat(other.acquire("handoff", second)).isTrue();
            leases.release("handoff", first, 0);
            assertThat(leases.acquire("handoff", UUID.randomUUID().toString())).isFalse();
            other.release("handoff", second, 0);
            assertThat(leases.acquire("handoff", UUID.randomUUID().toString())).isTrue();
        }
    }

    @Test void failureDoesNotSuppressNextRunOrBlockOtherJobs() throws Throwable {
        var calls = new AtomicInteger();
        assertThatThrownBy(() -> leases.execute("failure", TimeUnit.HOURS.toMillis(1), () -> {
            assertThat(TransactionSynchronizationManager.isActualTransactionActive()).isFalse();
            leases.execute("independent", 0, calls::incrementAndGet);
            throw new IllegalStateException("synthetic failure");
        })).hasMessage("synthetic failure");
        leases.execute("failure", 0, calls::incrementAndGet);
        assertThat(calls).hasValue(2);
    }

    private void expire(String job) {
        assertThat(jdbc.update("UPDATE scheduled_job_lease SET available_at = UTC_TIMESTAMP(6) - INTERVAL 1 SECOND WHERE job_name = ?", job))
                .isOne();
    }
}
