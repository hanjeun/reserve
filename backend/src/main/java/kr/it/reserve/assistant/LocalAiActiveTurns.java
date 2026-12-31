package kr.it.reserve.assistant;

import kr.it.reserve.global.error.BusinessException;

import java.time.Duration;
import java.io.IOException;
import java.io.InputStream;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.function.Supplier;

import static kr.it.reserve.global.error.ChatException.aiUnavailable;

final class LocalAiActiveTurns {
    private static final long STOP_TTL = Duration.ofMinutes(1).toNanos();
    private static final int MAX_RECENT_STOPS = 256;
    private record Key(long memberId, UUID requestId) {}

    private final Map<Key, Active> running = new HashMap<>();
    private final LinkedHashMap<Key, Long> recentStops = new LinkedHashMap<>();

    synchronized Active open(long memberId, UUID requestId) {
        var key = new Key(memberId, requestId);
        expireStops(System.nanoTime());
        if (recentStops.containsKey(key)) throw stopped();
        var active = new Active(key);
        if (running.putIfAbsent(key, active) != null) {
            throw new LocalAiFailure(LocalAiFailure.Reason.TURN_RUNNING);
        }
        return active;
    }

    synchronized void stop(long memberId, UUID requestId) {
        var key = new Key(memberId, requestId);
        long now = System.nanoTime();
        expireStops(now);
        // 중지가 전송보다 먼저 도착해도 해당 회원의 같은 요청만 막는다.
        recentStops.putLast(key, now);
        if (recentStops.size() > MAX_RECENT_STOPS) recentStops.pollFirstEntry();
        var active = running.get(key);
        if (active != null) active.interrupt();
    }

    private void expireStops(long now) {
        while (!recentStops.isEmpty() && now - recentStops.firstEntry().getValue() >= STOP_TTL) {
            recentStops.pollFirstEntry();
        }
    }

    private static BusinessException stopped() {
        return new LocalAiFailure(LocalAiFailure.Reason.TURN_STOPPED);
    }

    final class Active implements AutoCloseable {
        private final Key key;
        private volatile boolean cancelled;
        private Thread provider;
        private InputStream remoteBody;

        private Active(Key key) { this.key = key; }

        void check() { if (cancelled) throw stopped(); }

        private synchronized void interrupt() {
            cancelled = true;
            if (provider != null) provider.interrupt();
            if (remoteBody != null) {
                try { remoteBody.close(); } catch (IOException ignored) { /* 중지된 연결이다. */ }
            }
        }

        synchronized void watchBody(InputStream body) {
            check();
            remoteBody = body;
        }

        <T> T callModel(Supplier<T> operation) {
            return callModel(operation, () -> {});
        }

        <T> T callModel(Supplier<T> operation, Runnable heartbeat) {
            var task = new FutureTask<>(operation::get);
            synchronized (this) {
                check();
                // HTTP 대기만 중단한다. 서블릿과 예약·Redis 작업은 원래 스레드에 둔다.
                provider = Thread.ofVirtual().name("reserve-local-ai-request").start(task);
            }
            try {
                long deadline = System.nanoTime() + Duration.ofSeconds(25).toNanos();
                while (true) {
                    try {
                        T answer = task.get(2, TimeUnit.SECONDS);
                        check();
                        return answer;
                    } catch (TimeoutException waiting) {
                        check();
                        if (System.nanoTime() >= deadline) throw new LocalAiFailure(LocalAiFailure.Reason.MODEL_TIMEOUT);
                        heartbeat.run();
                    }
                }
            } catch (InterruptedException interrupted) {
                interrupt();
                Thread.currentThread().interrupt();
                throw stopped();
            } catch (ExecutionException failure) {
                Throwable cause = failure.getCause();
                if (cause instanceof Error error) throw error;
                if (cause instanceof LocalAiFailure rejected && rejected.stopsProvider()) throw rejected;
                check();
                if (cause instanceof RuntimeException runtime) throw runtime;
                throw aiUnavailable();
            } finally {
                synchronized (this) {
                    if (!task.isDone()) interrupt();
                    provider = null;
                    remoteBody = null;
                }
            }
        }

        @Override public void close() {
            synchronized (LocalAiActiveTurns.this) { running.remove(key, this); }
        }
    }
}
