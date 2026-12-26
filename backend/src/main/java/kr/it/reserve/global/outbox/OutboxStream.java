package kr.it.reserve.global.outbox;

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
import java.util.concurrent.ArrayBlockingQueue;
import java.util.function.LongConsumer;

/** 스트림은 커밋된 작업의 실행을 앞당긴다. 신호가 유실되면 기존 DB 스케줄러가 복구한다. */
@Slf4j
final class OutboxStream {
    static final String GROUP = "dispatch";
    private static final int BATCH = 32;
    private static final DefaultRedisScript<Long> ACK = new DefaultRedisScript<>("""
            local ack = redis.call('XACK', KEYS[1], ARGV[1], ARGV[2])
            if ack == 1 then redis.call('XDEL', KEYS[1], ARGV[2]) end
            return ack
            """, Long.class);

    private final ArrayBlockingQueue<Long> queued = new ArrayBlockingQueue<>(1024);
    private final StringRedisTemplate redis;
    private final StreamOperations<String, String, String> stream;
    private final String key;
    private final Consumer consumer;
    private final LongConsumer process;
    private final Clock clock;
    private final Duration idle;
    private boolean ready;
    private long recoverAfter;
    private long retryAfter;

    OutboxStream(StringRedisTemplate redis, String key, String worker, LongConsumer process,
                 Clock clock, Duration idle) {
        this.redis = redis;
        this.stream = redis.opsForStream();
        this.key = key;
        this.consumer = Consumer.from(GROUP, worker);
        this.process = process;
        this.clock = clock;
        this.idle = idle;
    }

    // 커밋 스레드는 Redis 연결이나 대기열 여유를 기다리지 않는다.
    void enqueue(long id) {
        queued.offer(id);
    }

    void tick() {
        long now = clock.millis();
        if (now < retryAfter) return;
        try {
            publish();
            drain();
        } catch (RuntimeException failure) {
            ready = false;
            retryAfter = now + 10_000;
            log.warn("Outbox stream unavailable, database scan retained: key={}, errorType={}",
                    key, failure.getClass().getSimpleName());
        }
    }

    void publish() {
        var options = XAddOptions.maxlen(10_000).approximateTrimming(true);
        for (int count = 0; count < BATCH; count++) {
            Long id = queued.peek();
            if (id == null) break;
            stream.add(key, Map.of("id", id.toString()), options);
            queued.remove();
        }
    }

    void drain() {
        if (!ready) {
            try {
                stream.createGroup(key, ReadOffset.from("0-0"), GROUP);
            } catch (DataAccessException error) {
                String message = error.getMostSpecificCause().getMessage();
                if (message == null || !message.contains("BUSYGROUP")) throw error;
            }
            ready = true;
        }

        long now = clock.millis();
        if (now >= recoverAfter) {
            recoverAfter = now + 15_000;
            var pending = stream.pending(key, GROUP, Range.unbounded(), BATCH, idle);
            if (pending != null) {
                for (var item : pending) {
                    consume(stream.claim(key, GROUP, consumer.getName(), idle, item.getId()));
                }
            }
        }
        consume(stream.read(consumer, StreamReadOptions.empty().count(BATCH),
                StreamOffset.create(key, ReadOffset.lastConsumed())));
    }

    private void consume(List<MapRecord<String, String, String>> entries) {
        if (entries == null) return;
        for (var entry : entries) {
            if (Thread.currentThread().isInterrupted()) return;
            String raw = entry.getValue().get("id");
            long id = parseId(raw);
            if (id > 0 && entry.getValue().size() == 1) {
                try {
                    process.accept(id);
                } catch (RuntimeException failure) {
                    log.warn("Outbox task left pending: key={}, errorType={}", key, failure.getClass().getSimpleName());
                    continue;
                }
            }
            // DB 처리 또는 재시도 예약이 커밋된 후 단일 그룹에서만 정리한다.
            redis.execute(ACK, List.of(key), GROUP, entry.getId().getValue());
        }
    }

    private static long parseId(String raw) {
        if (raw == null || raw.isEmpty() || raw.length() > 19) return 0;
        try {
            long id = Long.parseLong(raw);
            return Long.toString(id).equals(raw) ? id : 0;
        } catch (NumberFormatException ignored) {
            return 0;
        }
    }
}
