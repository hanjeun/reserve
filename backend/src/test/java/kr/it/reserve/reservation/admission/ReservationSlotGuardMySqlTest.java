package kr.it.reserve.reservation.admission;

import kr.it.reserve.global.error.ReservationException;
import kr.it.reserve.member.entity.Role;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.TestPropertySource;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.LocalTime;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;

@DirtiesContext
@EnabledIfEnvironmentVariable(named = "RESERVE_ADMISSION_MYSQL_TEST", matches = "1")
@TestPropertySource(properties = {
        "reserve.reservation.slot-lock-enabled=true",
        "spring.sql.init.mode=always",
        "spring.sql.init.schema-locations=classpath:db/manual/reservation-slot-guard.sql"
})
class ReservationSlotGuardMySqlTest extends ReservationAdmissionMySqlTest {

    @Test void anotherSlotCommitsWhileTheFirstReservationIsStillUncommitted() throws Exception {
        var locked = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        var tx = new TransactionTemplate(transactions);
        tx.setIsolationLevel(TransactionDefinition.ISOLATION_READ_COMMITTED);
        try (var pool = Executors.newFixedThreadPool(2)) {
            var first = pool.submit(() -> tx.executeWithoutResult(status -> {
                service.createReservation(bookingAt(LocalTime.NOON), customers.getFirst());
                locked.countDown();
                try { assertThat(release.await(15, TimeUnit.SECONDS)).isTrue(); }
                catch (InterruptedException interrupted) {
                    Thread.currentThread().interrupt();
                    throw new IllegalStateException(interrupted);
                }
            }));
            try {
                assertThat(locked.await(10, TimeUnit.SECONDS)).isTrue();
                var other = pool.submit(() -> service.createReservation(bookingAt(LocalTime.of(12, 30)), customers.get(1)));
                assertThat(other.get(7, TimeUnit.SECONDS)).isNotNull();
            } finally {
                release.countDown();
                first.get(10, TimeUnit.SECONDS);
            }
        }
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM reservation_slot_guard WHERE store_id = ?",
                Long.class, store.getId())).isEqualTo(2L);
    }

    @Test void oneSlotRemainsBoundedUnderBurstAndAUserCannotBookTwoTimesOnTheSameDay() throws Exception {
        store.setMaxCapacityPerSlot(3);
        stores.saveAndFlush(store);
        while (customers.size() < 10) customers.add(member(Role.USER));
        var results = parallel(customers.size(), i -> {
            try {
                service.createReservation(bookingAt(LocalTime.NOON), customers.get(i));
                return true;
            } catch (ReservationException full) {
                assertThat(full.getMessage()).contains("마감");
                return false;
            }
        });
        assertThat(results).filteredOn(Boolean.TRUE::equals).hasSize(3);
        assertThat(jdbc.queryForObject("SELECT SUM(guest_count) FROM reservation WHERE store_id = ?",
                Integer.class, store.getId())).isEqualTo(3);
        var freeMember = customers.get(results.indexOf(false));
        var onePerDay = parallel(2, i -> {
            try {
                service.createReservation(bookingAt(LocalTime.of(13, 30 * i)), freeMember);
                return true;
            } catch (ReservationException duplicate) {
                assertThat(duplicate.getMessage()).contains("중복");
                return false;
            }
        });
        assertThat(onePerDay).containsExactlyInAnyOrder(true, false);
    }

    @Test void rollbackReleasesAnEmptySlotAndDoesNotCommitAnIdempotencyRecord() {
        var request = bookingAt(LocalTime.NOON);
        var tx = new TransactionTemplate(transactions);
        tx.setIsolationLevel(TransactionDefinition.ISOLATION_READ_COMMITTED);
        tx.executeWithoutResult(status -> {
            service.createReservation(request, customers.getFirst());
            status.setRollbackOnly();
        });
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM reservation_slot_guard WHERE store_id = ?",
                Long.class, store.getId())).isZero();
        assertThat(service.createReservation(request, customers.getFirst())).isNotNull();
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM reservation WHERE store_id = ?",
                Integer.class, store.getId())).isOne();
    }
}
