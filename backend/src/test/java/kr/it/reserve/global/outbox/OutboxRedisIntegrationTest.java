package kr.it.reserve.global.outbox;

import jakarta.persistence.EntityManager;
import kr.it.reserve.config.oauth2.OAuthUnlinkService;
import kr.it.reserve.config.oauth2.outbox.OAuthUnlinkOutboxService;
import kr.it.reserve.config.oauth2.outbox.OAuthUnlinkScheduler;
import kr.it.reserve.config.oauth2.outbox.OAuthUnlinkTask;
import kr.it.reserve.config.oauth2.outbox.OAuthUnlinkTaskProcessor;
import kr.it.reserve.config.oauth2.outbox.OAuthUnlinkTaskRepository;
import kr.it.reserve.config.updates.EntityUpdates;
import kr.it.reserve.file.entity.FileDeletionTask;
import kr.it.reserve.file.repository.FileDeletionTaskRepository;
import kr.it.reserve.file.scheduler.FileDeletionScheduler;
import kr.it.reserve.file.service.FileDeletionOutboxService;
import kr.it.reserve.file.service.FileDeletionTaskProcessor;
import kr.it.reserve.file.service.FileStorageService;
import kr.it.reserve.global.outbox.OutboxSignal.Kind;
import kr.it.reserve.member.entity.AuthProvider;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.member.entity.Role;
import kr.it.reserve.notification.repository.ReservationNotificationRepository;
import kr.it.reserve.notification.service.ReservationNotificationDispatcher;
import kr.it.reserve.notification.service.ReservationNotificationService;
import kr.it.reserve.reservation.entity.Reservation;
import kr.it.reserve.reservation.service.ReservationUpdates.NotificationKind;
import kr.it.reserve.store.entity.Store;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.data.domain.Range;
import org.springframework.data.redis.connection.RedisStandaloneConfiguration;
import org.springframework.data.redis.connection.lettuce.LettuceConnectionFactory;
import org.springframework.data.redis.connection.stream.Consumer;
import org.springframework.data.redis.connection.stream.ReadOffset;
import org.springframework.data.redis.connection.stream.StreamOffset;
import org.springframework.data.redis.connection.stream.StreamReadOptions;
import org.springframework.data.redis.core.StreamOperations;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Clock;
import java.time.Duration;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.util.ArrayList;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

@EnabledIfEnvironmentVariable(named = "RESERVE_TEST_OUTBOX_REDIS", matches = "1")
@SpringBootTest(properties = {
        "spring.datasource.url=jdbc:h2:mem:outbox-stream;MODE=MySQL;DB_CLOSE_DELAY=-1",
        "reserve.scheduling.enabled=false",
        "reserve.redis.enabled=false"
})
class OutboxRedisIntegrationTest {
    private static final String PREFIX = "reserve:local:outbox:test:" + UUID.randomUUID() + ":";
    private static final Map<Kind, String> KEYS = Map.of(
            Kind.NOTIFICATION, PREFIX + "notification",
            Kind.FILE_DELETION, PREFIX + "file-deletion",
            Kind.OAUTH_UNLINK, PREFIX + "oauth-unlink");

    @TestConfiguration(proxyBeanMethods = false)
    static class LocalTest {
        @Bean(destroyMethod = "destroy")
        LettuceConnectionFactory loopbackRedis() {
            var port = Integer.parseInt(System.getenv().getOrDefault("RESERVE_TEST_STREAMS_PORT", "6379"));
            var config = new RedisStandaloneConfiguration("127.0.0.1", port);
            config.setPassword(System.getenv("RESERVE_TEST_OUTBOX_PASSWORD"));
            return new LettuceConnectionFactory(config);
        }

        @Bean
        StringRedisTemplate localTemplate(LettuceConnectionFactory factory) {
            return new StringRedisTemplate(factory);
        }

        @Bean(destroyMethod = "close")
        OutboxStreams testStreams(StringRedisTemplate redis, ReservationNotificationDispatcher notifications,
                                  FileDeletionTaskProcessor files, OAuthUnlinkTaskProcessor unlinks) {
            // 소비 시점을 시험에서 제어해 ACK 직전 중단을 재현한다.
            return new OutboxStreams(redis, PREFIX, notifications, files, unlinks, Clock.systemDefaultZone(), Duration.ZERO);
        }
    }

    @Autowired StringRedisTemplate redis;
    @Autowired OutboxStreams streams;
    @Autowired TransactionTemplate tx;
    @Autowired EntityManager em;
    @Autowired ReservationNotificationService notifications;
    @Autowired ReservationNotificationRepository notices;
    @Autowired ReservationNotificationDispatcher dispatcher;
    @Autowired FileDeletionOutboxService deletions;
    @Autowired FileDeletionTaskRepository files;
    @Autowired FileDeletionTaskProcessor fileProcessor;
    @Autowired FileDeletionScheduler fileScheduler;
    @Autowired OAuthUnlinkOutboxService unlinks;
    @Autowired OAuthUnlinkTaskRepository connections;
    @Autowired OAuthUnlinkTaskProcessor unlinkProcessor;
    @Autowired OAuthUnlinkScheduler unlinkScheduler;
    @MockitoBean FileStorageService storage;
    @MockitoBean OAuthUnlinkService provider;
    @MockitoBean EntityUpdates updates;

    @AfterEach
    void cleanup() {
        redis.delete(KEYS.values());
    }

    @Test
    void failedConsumerIsReclaimedAndMalformedIdsCannotRun() {
        String key = KEYS.get(Kind.NOTIFICATION);
        StreamOperations<String, String, String> ops = redis.opsForStream();
        AtomicInteger handled = new AtomicInteger();
        var stream = new OutboxStream(redis, key, "first", id -> {
            assertThat(id).isEqualTo(12L);
            throw new IllegalStateException("commit unavailable");
        }, Clock.systemUTC(), Duration.ZERO);
        stream.enqueue(12);
        stream.publish();
        redis.expire(key, Duration.ofMinutes(5));
        for (var invalid : new String[]{"0", "-1", "01", "+1", "9999999999999999999", "x"}) {
            ops.add(key, Map.of("id", invalid));
        }
        ops.add(key, Map.of("id", "7", "other", "value"));
        ops.add(key, Map.of("other", "3"));
        stream.drain();
        assertThat(ops.pending(key, OutboxStream.GROUP).getTotalPendingMessages()).isOne();
        assertThat(ops.size(key)).isOne();
        var replacement = new OutboxStream(redis, key, "second", id -> {
            assertThat(id).isEqualTo(12L);
            handled.incrementAndGet();
        }, Clock.systemUTC(), Duration.ZERO);
        replacement.drain();
        replacement.drain();
        assertThat(handled).hasValue(1);
        assertThat(ops.pending(key, OutboxStream.GROUP).getTotalPendingMessages()).isZero();
        assertThat(ops.size(key)).isZero();
    }

    int batchSize() {
        return 8;
    }

    @Test
    void rollbackCrashDuplicateRaceAndRedisLoss() throws Exception {
        when(provider.unlinkWithResult(eq(AuthProvider.GOOGLE), anyString(), anyLong()))
                .thenReturn(OAuthUnlinkService.Result.completed());
        tx.executeWithoutResult(status -> {
            enqueue(0);
            publishAll();
            assertThat(redis.countExistingKeys(KEYS.values())).isZero();
            status.setRollbackOnly();
        });
        publishAll();
        assertThat(redis.countExistingKeys(KEYS.values())).isZero();
        assertThat(notices.count() + files.count() + connections.count()).isZero();

        int batch = batchSize();
        tx.executeWithoutResult(status -> {
            for (int i = 1; i <= batch; i++) enqueue(i);
            publishAll();
            assertThat(redis.countExistingKeys(KEYS.values())).isZero();
        });
        for (int i = 0; i < batch * 2; i += 32) publishAll();
        for (Kind kind : Kind.values()) {
            stopBeforeAckAndRedeliver(kind, kind == Kind.NOTIFICATION ? batch * 2 : batch);
        }

        // 두 소비자와 기존 DB 스캔을 동시에 실행해도 행 잠금과 임대 ID가 적용된다.
        try (var peer = new OutboxStreams(redis, PREFIX, dispatcher, fileProcessor, unlinkProcessor,
                     Clock.systemDefaultZone(), Duration.ZERO);
             var pool = Executors.newVirtualThreadPerTaskExecutor()) {
            var futures = new ArrayList<Future<?>>();
            for (Kind kind : Kind.values()) {
                futures.add(pool.submit(streams.stream(kind)::drain));
                futures.add(pool.submit(peer.stream(kind)::drain));
            }
            futures.add(pool.submit(this::recover));
            for (var future : futures) future.get(30, TimeUnit.SECONDS);
        }
        StreamOperations<String, String, String> ops = redis.opsForStream();
        for (Kind kind : Kind.values()) {
            String key = KEYS.get(kind);
            for (int i = 0; i < batch * 4 && ops.size(key) > 0; i += 32) streams.stream(kind).drain();
            assertThat(ops.pending(key, OutboxStream.GROUP).getTotalPendingMessages()).isZero();
            assertThat(ops.size(key)).isZero();
        }
        verifyCompleted(batch);

        tx.executeWithoutResult(status -> enqueue(batch + 1));
        publishAll();
        assertThat(redis.delete(KEYS.values())).isEqualTo(3L);
        recover();
        recover();
        verifyCompleted(batch + 1);

        // 같은 소비자가 사라진 그룹을 다시 만들고 DB 스캔 없이 새 커밋을 처리해야 한다.
        tx.executeWithoutResult(status -> enqueue(batch + 2));
        try {
            streams.start();
            await().atMost(Duration.ofSeconds(35)).pollInterval(Duration.ofMillis(500)).untilAsserted(() -> {
                for (String key : KEYS.values()) {
                    assertThat(redis.hasKey(key)).isTrue();
                    assertThat(ops.size(key)).isZero();
                    assertThat(ops.pending(key, OutboxStream.GROUP).getTotalPendingMessages()).isZero();
                }
                verifyCompleted(batch + 2);
            });
        } finally {
            streams.close();
        }
    }

    private void stopBeforeAckAndRedeliver(Kind kind, int expected) {
        String key = KEYS.get(kind);
        StreamOperations<String, String, String> ops = redis.opsForStream();
        var records = ops.range(key, Range.unbounded());
        assertThat(records).hasSize(expected);
        ops.createGroup(key, ReadOffset.from("0-0"), OutboxStream.GROUP);
        var first = ops.read(Consumer.from(OutboxStream.GROUP, "stopped"), StreamReadOptions.empty().count(1),
                StreamOffset.create(key, ReadOffset.lastConsumed())).getFirst();
        long id = Long.parseLong(first.getValue().get("id"));
        switch (kind) {
            case NOTIFICATION -> dispatcher.dispatchOne(id);
            case FILE_DELETION -> fileProcessor.process(id, LocalDateTime.now());
            case OAUTH_UNLINK -> unlinkProcessor.process(id, LocalDateTime.now());
        }
        for (var record : records) {
            assertThat(record.getValue()).containsOnlyKeys("id");
            assertThat(record.getValue().get("id")).matches("[1-9][0-9]*");
            ops.add(key, record.getValue());
        }
        assertThat(ops.size(key)).isEqualTo(expected * 2L);
        assertThat(ops.pending(key, OutboxStream.GROUP).getTotalPendingMessages()).isOne();
    }

    private void publishAll() {
        for (Kind kind : Kind.values()) streams.stream(kind).publish();
        KEYS.values().forEach(key -> redis.expire(key, Duration.ofMinutes(5)));
    }

    private void enqueue(int number) {
        Member customer = savedMember("customer" + number, Role.USER);
        Member owner = savedMember("owner" + number, Role.BUSINESS);
        Store store = Store.builder().name("검증").owner(owner).build();
        em.persist(store);
        var reservation = Reservation.builder().member(customer).store(store).reservationDate(LocalDate.of(2031, 1, 1))
                .reservationTime(LocalTime.NOON).guestCount(1).status(Reservation.ReservationStatus.CONFIRMED).build();
        em.persist(reservation);
        notifications.enqueue(reservation, NotificationKind.CHANGED);
        deletions.enqueue("fixture/" + number, "TEST", (long) number);
        unlinks.enqueue(customer.getId(), AuthProvider.GOOGLE, "synthetic-" + number);
    }

    private Member savedMember(String name, Role role) {
        Member member = Member.builder().name(name).email(name + "@example.test").role(role).termsAgreed(true).build();
        em.persist(member);
        return member;
    }

    private void recover() {
        dispatcher.dispatch();
        fileScheduler.deleteQueuedFiles();
        unlinkScheduler.processQueuedUnlinks();
    }

    private void verifyCompleted(int count) {
        var delivered = notices.findAll();
        assertThat(delivered).hasSize(count * 2).allSatisfy(item -> {
            assertThat(item.getNextAttemptAt()).isNull();
            assertThat(item.getDeliveredAt()).isNotNull();
        });
        var recipients = delivered.stream().map(item -> item.getRecipient().getId()).toList();
        assertThat(recipients).doesNotHaveDuplicates();
        for (Long recipient : recipients) {
            verify(updates).publish(eq(EntityUpdates.Domain.SYSTEM_NOTIFICATION), eq(0L),
                    isNull(), isNull(), eq(EntityUpdates.Operation.INVALIDATED), eq(false), eq(Set.of(recipient)), eq(false));
        }
        verify(updates, times(count * 2)).publish(eq(EntityUpdates.Domain.SYSTEM_NOTIFICATION), eq(0L),
                isNull(), isNull(), eq(EntityUpdates.Operation.INVALIDATED), eq(false), anySet(), eq(false));
        assertThat(files.findAll()).hasSize(count).allSatisfy(task -> {
            assertThat(task.getStatus()).isEqualTo(FileDeletionTask.Status.COMPLETED);
            assertThat(task.getTarget()).isNull();
        });
        assertThat(connections.findAll()).hasSize(count).allSatisfy(task -> {
            assertThat(task.getStatus()).isEqualTo(OAuthUnlinkTask.Status.COMPLETED);
            assertThat(task.getEncryptedAccessToken()).isNull();
        });
        for (int i = 1; i <= count; i++) {
            verify(storage).deleteFileRequired("fixture/" + i);
            verify(provider).unlinkWithResult(eq(AuthProvider.GOOGLE), eq("synthetic-" + i), anyLong());
        }
        verify(storage, times(count)).deleteFileRequired(anyString());
        verify(provider, times(count)).unlinkWithResult(any(), anyString(), anyLong());
    }
}
