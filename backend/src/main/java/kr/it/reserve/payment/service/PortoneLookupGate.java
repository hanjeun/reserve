package kr.it.reserve.payment.service;

import io.sentry.Scope;
import io.sentry.ScopeType;
import io.sentry.Sentry;
import io.sentry.SentryLevel;
import kr.it.reserve.global.redis.RedisFailureBackoff;
import kr.it.reserve.global.redis.RedisNamespace;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.env.Environment;
import org.springframework.core.env.Profiles;
import org.springframework.core.io.ClassPathResource;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.script.DefaultRedisScript;
import org.springframework.stereotype.Component;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Clock;
import java.time.Duration;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.util.HexFormat;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;

@Slf4j
@Component
final class PortoneLookupGate {
    static final Duration AUTHENTICATION_DELAY = Duration.ofMinutes(30);
    static final Duration TRANSIENT_DELAY = Duration.ofMinutes(1);
    private static final Duration PROBE_LEASE = Duration.ofMinutes(2);
    private static final Duration MAX_PROBE_BACKOFF = Duration.ofHours(6);
    private static final DefaultRedisScript<Long> SCRIPT = new DefaultRedisScript<>();
    static {
        SCRIPT.setLocation(new ClassPathResource("redis/portone-lookup.lua"));
        SCRIPT.setResultType(Long.class);
    }

    record Permit(String probeToken) {
        static final Permit NORMAL = new Permit("");
        boolean probing() { return !probeToken.isEmpty(); }
    }

    enum PauseCause {
        AUTHENTICATION("authentication"),
        AUTHORIZATION("authorization"),
        RATE_LIMIT("rate_limit"),
        UPSTREAM("upstream"),
        TRANSPORT("transport"),
        INVALID_PROBE("invalid_probe");

        private final String code;

        PauseCause(String code) {
            this.code = code;
        }
    }

    private final Clock clock;
    private final StringRedisTemplate redis;
    private final RedisFailureBackoff backoff = new RedisFailureBackoff();
    private final boolean shared;
    private final String key;
    private record Pending(long until, PauseCause cause) {}
    private final AtomicReference<Pending> unrecorded = new AtomicReference<>();
    private long localUntil;
    private long localDelay;
    private String localProbe = "";

    @Autowired
    PortoneLookupGate(ObjectProvider<StringRedisTemplate> redis, ObjectProvider<RedisNamespace> namespace,
                      Environment environment, @Value("${portone.store-id:}") String storeId) {
        this(Clock.systemUTC(), redis.getIfAvailable(), namespace.getIfAvailable(), storeId,
                environment.getProperty("reserve.redis.enabled", Boolean.class, false)
                        || environment.acceptsProfiles(Profiles.of("prod | blue | green")));
    }

    PortoneLookupGate(Clock clock, StringRedisTemplate redis, RedisNamespace namespace, String storeId, boolean shared) {
        this.clock = clock;
        this.redis = redis;
        this.shared = shared;
        this.key = namespace == null ? null : namespace.prefix() + "payment:pg-lookup:v1:" + storeDigest(storeId);
        if (shared && (redis == null || key == null)) {
            log.error("Automatic PortOne checks require the shared lookup gate");
        }
    }

    static PortoneLookupGate local(Clock clock) {
        return new PortoneLookupGate(clock, null, null, "", false);
    }

    Permit acquire() {
        Pending pending = unrecorded.get();
        if (pending != null) {
            long delay = Math.max(1, pending.until() - clock.millis());
            if (transition("pause", "", delay) == 1) suspended(pending.cause(), Duration.ofMillis(delay));
            unrecorded.compareAndSet(pending, null);
        }
        String token = UUID.randomUUID().toString();
        return switch ((int) transition("acquire", token, PROBE_LEASE.toMillis())) {
            case 1 -> Permit.NORMAL;
            case 2 -> new Permit(token);
            default -> throw new PortoneService.AutomaticLookupDeferredException();
        };
    }

    void recovered(Permit permit) {
        // 차단 전에 출발한 요청이나 소유권을 잃은 확인 요청은 새 차단을 해제할 수 없다.
        if (!permit.probing()) return;
        if (transition("recover", permit.probeToken(), 0) != 1) {
            throw new PortoneService.AutomaticLookupDeferredException();
        }
        log.info("Automatic PortOne checks resumed after a verified lookup");
    }

    void pause(Permit permit, Duration delay, PauseCause cause) {
        try {
            if (transition("pause", permit.probeToken(), delay.toMillis()) == 1) {
                suspended(cause, delay);
            }
        } catch (PortoneService.AutomaticLookupDeferredException unavailable) {
            // 응답 직후 공유 저장이 실패해도 이 프로세스의 다음 발신 전에 차단을 먼저 전달한다.
            var pending = new Pending(clock.millis() + delay.toMillis(), cause);
            unrecorded.accumulateAndGet(pending, (old, next) -> old == null || next.until() > old.until() ? next : old);
        }
    }

    private void suspended(PauseCause cause, Duration delay) {
        log.error("Automatic PortOne checks suspended: reason={}, retryAfterSeconds={}", cause.code, delay.toSeconds());
        if (Sentry.isEnabled()) {
            try {
                // 차단을 발견한 HTTP 요청의 사용자·주소·breadcrumb을 운영 알림에 넣지 않는다.
                Sentry.getCurrentScopes().configureScope(ScopeType.COMBINED, configured -> {
                    var alert = new Scope(configured.getOptions());
                    alert.setTag("reason", cause.code);
                    configured.getClient().captureMessage("Automatic PortOne checks suspended", SentryLevel.ERROR, alert);
                });
            } catch (RuntimeException unavailable) {
                log.warn("PortOne lookup alert delivery unavailable: errorType={}", unavailable.getClass().getSimpleName());
            }
        }
    }

    Duration rateLimitDelay(String header) {
        if (header == null) return TRANSIENT_DELAY;
        String value = header.trim();
        long seconds;
        try {
            seconds = Long.parseLong(value);
        } catch (NumberFormatException nonNumeric) {
            if (value.matches("[0-9]+")) return Duration.ofSeconds(Integer.MAX_VALUE);
            try {
                var retryAt = ZonedDateTime.parse(value, DateTimeFormatter.RFC_1123_DATE_TIME).toInstant();
                seconds = Duration.between(clock.instant(), retryAt).toSeconds() + 1;
            } catch (DateTimeParseException invalid) {
                return TRANSIENT_DELAY;
            }
        }
        return Duration.ofSeconds(Math.clamp(seconds, TRANSIENT_DELAY.toSeconds(), Integer.MAX_VALUE));
    }

    private long transition(String operation, String token, long delay) {
        if (!shared) return localTransition(operation, token, delay);
        if (redis == null || key == null || !backoff.available()) throw new PortoneService.AutomaticLookupDeferredException();
        try {
            Long result = redis.execute(SCRIPT, List.of(key), operation, token, Long.toString(delay),
                    Long.toString(MAX_PROBE_BACKOFF.toMillis()));
            if (result == null || result < 0 || result > 2) throw new IllegalStateException("Invalid PortOne lookup gate result");
            return result;
        } catch (RuntimeException failure) {
            backoff.failed(failure);
            throw new PortoneService.AutomaticLookupDeferredException();
        }
    }

    private synchronized long localTransition(String operation, String token, long delay) {
        long now = clock.millis();
        if ("acquire".equals(operation)) {
            if (localUntil == 0) return 1;
            if (localUntil > now) return 0;
            localProbe = token;
            localUntil = now + delay;
            return 2;
        }
        if ("recover".equals(operation)) {
            if (!localProbe.equals(token) || localUntil <= now) return 0;
            localProbe = "";
            localUntil = 0;
            localDelay = 0;
            return 1;
        }
        if (!token.isEmpty() && !token.equals(localProbe)) return 0;
        boolean first = localUntil == 0;
        long repeated = token.isEmpty() ? localDelay : Math.min(MAX_PROBE_BACKOFF.toMillis(), localDelay * 2);
        localDelay = Math.max(delay, repeated);
        localUntil = Math.max(localProbe.isEmpty() ? localUntil : 0, now + localDelay);
        localProbe = "";
        return first ? 1 : 0;
    }

    private static String storeDigest(String storeId) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(storeId.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException failure) {
            throw new IllegalStateException("SHA-256 is required", failure);
        }
    }
}
