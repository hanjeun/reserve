package kr.it.reserve.global.ratelimit;

import java.time.Clock;
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import static kr.it.reserve.global.ratelimit.ResourceRateLimiter.*;

/** Redis를 명시적으로 쓰지 않는 인스턴스에서만 정책을 적용한다. */
final class LocalResourceRateLimiter {
    private static final int MAX_SUBJECTS = 20_000;
    private static final long CLEANUP_INTERVAL_MILLIS = 60_000;

    private record Entry(long time, String category, Usage usage) { }

    private static final class Subject {
        private final Deque<Entry> history = new ArrayDeque<>();
        private final Map<String, Long> uploads = new HashMap<>();
        private long expiresAt;
    }

    private final Clock clock;
    private final Map<String, Subject> subjects = new HashMap<>();
    private long cleanupAt;

    LocalResourceRateLimiter(Clock clock) {
        this.clock = clock;
    }

    synchronized long acquire(String key, String category, String receipt, Usage usage, List<Window> windows) {
        long now = clock.millis();
        if (now >= cleanupAt) {
            subjects.values().removeIf(subject -> subject.expiresAt <= now);
            cleanupAt = now + CLEANUP_INTERVAL_MILLIS;
        }
        Subject subject = subjects.get(key);
        if (subject == null) {
            if (subjects.size() >= MAX_SUBJECTS) throw ResourceLimitException.unavailable();
            subject = new Subject();
        }
        subject.history.removeIf(entry -> entry.time() <= now - HISTORY_MILLIS);
        subject.uploads.values().removeIf(expiresAt -> expiresAt <= now);
        boolean holdsUploadLease = usage.files() > 0;
        long retry = holdsUploadLease && subject.uploads.size() >= MAX_ACTIVE_UPLOADS ? UPLOAD_RETRY_MILLIS : 0;
        for (Window window : windows) {
            retry = Math.max(retry, waitForWindow(subject.history, category, usage, now, window));
        }
        if (retry > 0) return retry;

        subject.history.addLast(new Entry(now, category, usage));
        subject.expiresAt = now + HISTORY_MILLIS;
        if (holdsUploadLease) subject.uploads.put(receipt, now + UPLOAD_LEASE_MILLIS);
        subjects.put(key, subject);
        return 0;
    }

    synchronized void release(String key, String receipt) {
        Subject subject = subjects.get(key);
        if (subject != null) subject.uploads.remove(receipt);
    }

    private static long waitForWindow(Deque<Entry> history, String category, Usage usage, long now, Window window) {
        long needed = usage.units(window.measure());
        if (needed > window.capacity()) return window.millis();

        long cutoff = now - window.millis();
        long used = 0;
        for (Entry entry : history) {
            if (applies(entry, category, cutoff, window)) used += entry.usage().units(window.measure());
        }
        long excess = used + needed - window.capacity();
        if (excess <= 0) return 0;
        for (Entry entry : history) {
            if (!applies(entry, category, cutoff, window)) continue;
            excess -= entry.usage().units(window.measure());
            if (excess <= 0) return entry.time() - cutoff;
        }
        throw new IllegalStateException("Invalid resource rate limit window");
    }

    private static boolean applies(Entry entry, String category, long cutoff, Window window) {
        return entry.time() > cutoff && (!window.sameCategory() || category.equals(entry.category()));
    }
}
