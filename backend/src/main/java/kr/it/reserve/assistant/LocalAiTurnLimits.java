package kr.it.reserve.assistant;

import kr.it.reserve.global.redis.RedisFailureBackoff;
import kr.it.reserve.global.redis.RedisNamespace;
import kr.it.reserve.member.entity.Member;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.script.DefaultRedisScript;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.YearMonth;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

import static kr.it.reserve.assistant.LocalAiFailure.Reason.*;
import static kr.it.reserve.global.error.ChatException.aiUnavailable;

final class LocalAiTurnLimits {
    static final int PER_MONTH = 300;
    private static final int RUN_LEASE_MS = 60_000;
    static final int PROVIDER_PER_MINUTE = 3;
    private static final int PER_DAY = 20;
    static final int CHECKS_PER_MINUTE = 8;
    private static final int CHECKS_PER_DAY = 80;
    private static final String WINDOW_LIMIT = """
            local function limited(key, now, window, maximum, reason)
                local rows = redis.call('ZRANGEBYSCORE', key, '(' .. (now - window), '+inf', 'WITHSCORES')
                local first = #rows - 2 * tonumber(maximum) + 2
                if first < 2 then return nil end
                return -(reason * 10000000 + math.ceil((tonumber(rows[first]) + window - now) / 1000))
            end
            """;
    private static final DefaultRedisScript<Long> ACQUIRE_TURN = new DefaultRedisScript<>(WINDOW_LIMIT + """
            local time = redis.call('TIME')
            local now = tonumber(time[1]) * 1000 + math.floor(tonumber(time[2]) / 1000)
            if now >= tonumber(ARGV[5]) then return 7 end
            redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now - 172800000)
            if redis.call('ZSCORE', KEYS[1], ARGV[1]) or redis.call('ZSCORE', KEYS[3], ARGV[1]) then return 2 end
            if redis.call('GET', KEYS[2]) then return 1 end
            local blocked = limited(KEYS[1], now, 86400000, ARGV[4], 10) or limited(KEYS[1], now, 60000, ARGV[3], 10)
            if blocked then return blocked end
            redis.call('SET', KEYS[2], ARGV[1], 'PX', ARGV[2])
            redis.call('ZADD', KEYS[1], now, ARGV[1])
            redis.call('PEXPIRE', KEYS[1], 172800000)
            return 0
            """, Long.class);
    private static final DefaultRedisScript<Long> RESERVE_BUDGET = new DefaultRedisScript<>(WINDOW_LIMIT + """
            local time = redis.call('TIME')
            local now = tonumber(time[1]) * 1000 + math.floor(tonumber(time[2]) / 1000)
            if now >= tonumber(ARGV[6]) then return 7 end
            if redis.call('GET', KEYS[2]) ~= ARGV[1] then return 1 end
            if ARGV[8] == 'true' and redis.call('GET', KEYS[4]) then return 3 end
            local grantLimit = tonumber(ARGV[7])
            if grantLimit > 0 then
                local used = redis.call('GET', KEYS[5])
                if not used or not string.match(used, '^%d+$') or redis.call('PTTL', KEYS[5]) <= 0 then return 9 end
                if tonumber(used) >= grantLimit then return 8 end
            end
            redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now - 172800000)
            if redis.call('ZSCORE', KEYS[1], ARGV[1]) then return 2 end
            if tonumber(redis.call('GET', KEYS[3]) or '0') >= tonumber(ARGV[4]) then return -(60000000 + math.ceil((tonumber(ARGV[5]) - 86400000 - now) / 1000)) end
            local blocked = limited(KEYS[1], now, 86400000, ARGV[3], 5) or limited(KEYS[1], now, 60000, ARGV[2], 4)
            if blocked then return blocked end
            if grantLimit > 0 then redis.call('INCR', KEYS[5]) end
            redis.call('ZADD', KEYS[1], now, ARGV[1])
            redis.call('PEXPIRE', KEYS[1], 172800000)
            redis.call('INCR', KEYS[3])
            redis.call('PEXPIREAT', KEYS[3], ARGV[5])
            return 0
            """, Long.class);
    private static final DefaultRedisScript<Long> RELEASE = new DefaultRedisScript<>("""
            if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end
            return 0
            """, Long.class);

    private final StringRedisTemplate redis;
    private final RedisFailureBackoff backoff = new RedisFailureBackoff();
    private final Instant creditUntil;
    private final Instant cutoff;
    private final Clock clock;
    private final boolean pilot;
    private final boolean offline;
    private final String prefix;
    private final int grantLimit;
    private final LocalAiCredits credits;
    private final AtomicBoolean creditStopped = new AtomicBoolean();
    private volatile Instant providerRetryAt = Instant.MIN;

    LocalAiTurnLimits(StringRedisTemplate redis, Instant creditUntil) {
        this(redis, RedisNamespace.LOCAL, creditUntil, creditUntil, 0, Clock.systemUTC());
    }

    LocalAiTurnLimits(StringRedisTemplate redis, RedisNamespace namespace, Instant creditUntil, Instant cutoff, int grantLimit, Clock clock) {
        this(redis, namespace, creditUntil, cutoff, grantLimit, clock, false);
    }

    LocalAiTurnLimits(StringRedisTemplate redis, RedisNamespace namespace, Instant creditUntil, Instant cutoff,
                      int grantLimit, Clock clock, boolean localOnly) {
        this.redis = redis;
        this.creditUntil = creditUntil;
        this.cutoff = cutoff;
        this.clock = clock;
        this.pilot = namespace == RedisNamespace.PRODUCTION;
        this.offline = namespace == RedisNamespace.LOCAL && localOnly;
        this.prefix = namespace.prefix() + "{ai-store-search}:";
        this.grantLimit = grantLimit;
        this.credits = namespace == RedisNamespace.LOCAL && redis != null ? new LocalAiCredits(redis, prefix) : null;
    }

    boolean offline() { return offline; }

    // 기존 접근 심사를 통과한 회원만 사용해요. 로컬 관리자는 프로 한도를 미리 볼 수 있어요.
    LocalAiCredits credits(Member member) {
        return credits != null && (member.isAdmin() || member.hasPro(clock.instant())) ? credits : null;
    }

    // 로컬 전용 조회에도 Redis 잠금과 요청 예산을 적용해요. 공급자 호출은 별도로 차단해요.
    private String limitUntil() {
        return Long.toString(offline ? Long.MAX_VALUE : cutoff.toEpochMilli());
    }

    boolean configured() {
        return redis != null && (!pilot || grantLimit > 0) && backoff.available()
                && (offline || clock.instant().isBefore(cutoff));
    }

    boolean providerAvailable() {
        if (offline || !configured() || creditStopped.get() || clock.instant().isBefore(providerRetryAt)) return false;
        try {
            if (redis.opsForValue().get(creditKey()) != null) return false;
            if (!pilot) return true;
            String used = redis.opsForValue().get(grantKey());
            if (used == null || !used.matches("[0-9]+") || Long.parseLong(used) >= grantLimit) return false;
            Long remaining = redis.getExpire(grantKey(), TimeUnit.MILLISECONDS);
            return remaining != null && remaining > 0;
        } catch (NumberFormatException invalid) {
            return false;
        } catch (RuntimeException failure) {
            backoff.failed(failure);
            return false;
        }
    }

    private void requireConfigured() {
        if (pilot && !clock.instant().isBefore(cutoff)) throw new LocalAiFailure(CREDIT_WINDOW_CLOSED);
        if (!configured()) throw aiUnavailable();
    }

    Runnable acquire(long memberId, UUID id) {
        requireConfigured();
        String member = prefix + "member:" + memberId;
        String active = member + ":active";
        // 분류에 필요한 후보 조회도 같은 실행 잠금과 입장 한도를 지킨다.
        check(execute(ACQUIRE_TURN, List.of(member + ":turns", active, member + ":attempts"), id.toString(),
                String.valueOf(RUN_LEASE_MS), String.valueOf(CHECKS_PER_MINUTE), String.valueOf(CHECKS_PER_DAY),
                limitUntil()), false);
        return () -> release(active, id);
    }

    void reserveLookup(long memberId, UUID id) { reserve(memberId, id, false); }

    void reserveProvider(long memberId, UUID id) {
        if (offline) throw aiUnavailable();
        if (creditStopped.get()) throw new LocalAiFailure(CREDIT_PAUSED);
        Instant now = clock.instant();
        Instant retryAt = providerRetryAt;
        if (now.isBefore(retryAt)) {
            throw new LocalAiFailure(PROVIDER_PAUSED, Math.ceilDiv(Duration.between(now, retryAt).toNanos(), 1_000_000_000L));
        }
        reserve(memberId, id, true);
    }

    // 인증 거절 직후 같은 설정으로 예산을 반복 예약하지 않아요. 새 인스턴스와 무료 조회에는 적용하지 않아요.
    void pauseForProviderAccess() {
        providerRetryAt = clock.instant().plusSeconds(60);
    }

    private void reserve(long memberId, UUID id, boolean provider) {
        requireConfigured();
        YearMonth month = YearMonth.now(clock.withZone(ZoneOffset.UTC));
        long expires = month.plusMonths(1).atDay(2).atStartOfDay().toInstant(ZoneOffset.UTC).toEpochMilli();
        String member = prefix + "member:" + memberId;
        // 공급사 한도는 이미 기록된 시도와 운영에서 승인한 크레딧 사용량을 이어서 계산한다.
        // 기기 안에서만 처리하는 대화는 입장 한도 안에서 조건을 이어 받아요. 공급사 예산과 섞지 않아요.
        String attempts = member + (provider ? ":attempts" : offline ? ":offline-attempts" : ":lookup-attempts");
        String monthly = prefix + (provider ? "month:" : offline ? "offline-month:" : "lookup-month:") + month;
        check(execute(RESERVE_BUDGET, List.of(attempts, member + ":active", monthly, creditKey(), grantKey()), id.toString(),
                String.valueOf(provider ? PROVIDER_PER_MINUTE : CHECKS_PER_MINUTE), String.valueOf(offline ? CHECKS_PER_DAY : PER_DAY),
                String.valueOf(PER_MONTH), String.valueOf(expires),
                limitUntil(), String.valueOf(provider ? grantLimit : 0), String.valueOf(provider)), provider);
    }

    private Long execute(DefaultRedisScript<Long> script, List<String> keys, String... arguments) {
        try {
            return redis.execute(script, keys, (Object[]) arguments);
        } catch (RuntimeException failure) {
            backoff.failed(failure);
            throw new LocalAiFailure(LIMIT_UNAVAILABLE);
        }
    }

    private void check(Long result, boolean provider) {
        if (result == null) throw new LocalAiFailure(LIMIT_UNAVAILABLE);
        long seconds = result < 0 ? -result % 10_000_000 : 0;
        long code = result < 0 ? -result / 10_000_000 : result;
        if (code < 0 || code > 10 || result < 0 && seconds == 0) throw new LocalAiFailure(LIMIT_UNAVAILABLE);
        if (offline && (code == 4 || code == 5 || code == 10)) {
            var reason = code == 10 ? TURN_RATE : code == 4 ? LOCAL_MINUTE : LOCAL_DAY;
            throw new LocalAiFailure(reason, seconds, "무료 모드의 질문 한도는 1분에 %d건, 24시간에 %d건이에요."
                    .formatted(CHECKS_PER_MINUTE, CHECKS_PER_DAY));
        }
        switch ((int) code) {
            case 0 -> { }
            case 1 -> throw new LocalAiFailure(LOCAL_BUSY);
            case 2 -> throw new LocalAiFailure(TURN_DUPLICATE);
            case 3 -> throw new LocalAiFailure(CREDIT_PAUSED);
            case 4 -> throw new LocalAiFailure(provider ? PROVIDER_MINUTE : LOCAL_MINUTE, seconds);
            case 5 -> throw new LocalAiFailure(provider ? PROVIDER_DAY : LOCAL_DAY, seconds);
            case 6 -> throw new LocalAiFailure(provider ? PROVIDER_MONTH : LOCAL_MONTH, seconds);
            case 7 -> throw new LocalAiFailure(CREDIT_WINDOW_CLOSED);
            case 8 -> throw new LocalAiFailure(CREDIT_GRANT_LIMIT);
            case 9 -> throw new LocalAiFailure(CREDIT_GRANT_UNAVAILABLE);
            case 10 -> throw new LocalAiFailure(TURN_RATE, seconds);
            default -> throw aiUnavailable();
        }
    }

    void stopForCredits() {
        creditStopped.set(true);
        Duration remaining = Duration.between(clock.instant(), creditUntil);
        if (remaining.isNegative() || remaining.isZero()) return;
        try {
            redis.opsForValue().set(creditKey(), "1", remaining);
        } catch (RuntimeException failure) {
            backoff.failed(failure);
        }
    }

    private String creditKey() {
        return prefix + "credits-stopped:" + creditUntil.getEpochSecond();
    }

    private String grantKey() { return prefix + "grant:" + creditUntil.getEpochSecond(); }

    private void release(String active, UUID id) {
        try {
            redis.execute(RELEASE, List.of(active), id.toString());
        } catch (RuntimeException failure) {
            backoff.failed(failure);
        }
    }
}
