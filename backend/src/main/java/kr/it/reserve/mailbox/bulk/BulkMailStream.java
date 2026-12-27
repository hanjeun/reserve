package kr.it.reserve.mailbox.bulk;

import lombok.extern.slf4j.Slf4j;
import org.springframework.dao.DataAccessException;
import org.springframework.data.domain.Range;
import org.springframework.data.redis.connection.RedisStreamCommands.XAddOptions;
import org.springframework.data.redis.connection.stream.Consumer;
import org.springframework.data.redis.connection.stream.MapRecord;
import org.springframework.data.redis.connection.stream.ReadOffset;
import org.springframework.data.redis.connection.stream.StreamOffset;
import org.springframework.data.redis.connection.stream.StreamReadOptions;
import org.springframework.data.redis.core.StreamOperations;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.script.DefaultRedisScript;

import java.time.Clock;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.UUID;

@Slf4j
final class BulkMailStream {
    private static final int CHUNK = 16;
    private static final String GROUP = "delivery";
    private static final DefaultRedisScript<Long> ACK = new DefaultRedisScript<>("""
            local n = redis.call('XACK', KEYS[1], ARGV[1], ARGV[2])
            if n == 1 then redis.call('XDEL', KEYS[1], ARGV[2]) end
            return n
            """, Long.class);
    private final StringRedisTemplate redis;
    private final StreamOperations<String, String, String> stream;
    private final String key;
    private final BulkMailStore store;
    private final BulkMailWorker worker;
    private final boolean local;
    private final Clock clock;
    private final Consumer consumer = Consumer.from(GROUP, "sender");
    private boolean groupReady;
    private long nextRecovery;

    BulkMailStream(StringRedisTemplate redis, String key, BulkMailStore store, BulkMailWorker worker,
                   boolean local, Clock clock) {
        this.redis = redis;
        this.stream = redis.opsForStream();
        this.key = key;
        this.store = store;
        this.worker = worker;
        this.local = local;
        this.clock = clock;
    }

    void tick() {
        try {
            publish();
            drain();
        } catch (RuntimeException failure) {
            groupReady = false;
            log.warn("Bulk mail dispatch deferred: errorType={}", failure.getClass().getSimpleName());
        }
    }

    void publish() {
        long now = clock.millis();
        var options = XAddOptions.maxlen(10_000).approximateTrimming(true);
        for (String id : store.due(now, CHUNK, local)) {
            if (store.reservePublish(id, now)) stream.add(key, Map.of("job", id), options);
        }
    }

    void drain() {
        if (!groupReady) {
            try {
                stream.createGroup(key, ReadOffset.from("0-0"), GROUP);
            } catch (DataAccessException error) {
                String message = error.getMostSpecificCause().getMessage();
                if (message == null || !message.contains("BUSYGROUP")) throw error;
            }
            groupReady = true;
        }
        long now = clock.millis();
        if (now >= nextRecovery) {
            nextRecovery = now + 15_000;
            var idle = Duration.ofMillis(BulkMailStore.LEASE_MS);
            var pending = stream.pending(key, GROUP, Range.unbounded(), CHUNK, idle);
            if (pending != null) {
                for (var row : pending) {
                    consume(stream.claim(key, GROUP, consumer.getName(), idle, row.getId()));
                }
            }
        }
        consume(stream.read(consumer, StreamReadOptions.empty().count(CHUNK),
                StreamOffset.create(key, ReadOffset.lastConsumed())));
    }

    private void consume(List<MapRecord<String, String, String>> records) {
        if (records == null) return;
        for (var record : records) {
            if (Thread.currentThread().isInterrupted()) return;
            String id = record.getValue().get("job");
            try {
                if (valid(id)) worker.handle(id);
                // DB 커밋·재시도 예약이 끝난 뒤에만 단일 소비 그룹의 항목을 정리해요.
                redis.execute(ACK, List.of(key), GROUP, record.getId().getValue());
            } catch (RuntimeException failure) {
                log.warn("Bulk mail job pending: errorType={}", failure.getClass().getSimpleName());
            }
        }
    }

    private static boolean valid(String id) {
        if (id == null || id.length() != 36) return false;
        try {
            return UUID.fromString(id).toString().equals(id);
        } catch (IllegalArgumentException e) {
            return false;
        }
    }
}
