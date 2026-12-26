package kr.it.reserve.global.outbox;

import kr.it.reserve.global.outbox.OutboxSignal.Kind;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.transaction.event.TransactionPhase;
import org.springframework.transaction.event.TransactionalEventListener;

import java.time.Clock;
import java.time.Duration;
import java.time.LocalDateTime;
import java.util.EnumMap;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

final class OutboxStreams implements AutoCloseable {
    private final EnumMap<Kind, OutboxStream> streams = new EnumMap<>(Kind.class);
    private final AtomicBoolean started = new AtomicBoolean();
    private final ScheduledExecutorService timer = Executors.newScheduledThreadPool(Kind.values().length,
            Thread.ofPlatform().daemon(true).name("outbox-stream-", 1).factory());

    OutboxStreams(StringRedisTemplate redis, String prefix, OutboxHandlers.Notification notifications,
                  OutboxHandlers.FileDeletion files, OutboxHandlers.OAuthUnlink unlinks, Clock clock, Duration idle) {
        String worker = UUID.randomUUID().toString();
        streams.put(Kind.NOTIFICATION, new OutboxStream(redis, prefix + "notification", worker,
                notifications::dispatchOne, clock, idle));
        streams.put(Kind.FILE_DELETION, new OutboxStream(redis, prefix + "file-deletion", worker,
                id -> files.process(id, LocalDateTime.now(clock)), clock, idle));
        streams.put(Kind.OAUTH_UNLINK, new OutboxStream(redis, prefix + "oauth-unlink", worker,
                id -> unlinks.process(id, LocalDateTime.now(clock)), clock, idle));
    }

    @TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT)
    public void onCommit(OutboxSignal signal) {
        stream(signal.kind()).enqueue(signal.taskId());
    }

    OutboxStream stream(Kind kind) {
        return streams.get(kind);
    }

    void start() {
        if (!started.compareAndSet(false, true)) return;
        // 파일이나 OAuth 네트워크 지연이 알림 처리와 기존 스케줄러를 점유하지 않게 한다.
        streams.values().forEach(stream -> timer.scheduleWithFixedDelay(stream::tick, 0, 500, TimeUnit.MILLISECONDS));
    }

    @Override
    public void close() {
        timer.shutdownNow();
    }
}
