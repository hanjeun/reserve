package kr.it.reserve.assistant;

import kr.it.reserve.global.error.BusinessException;
import kr.it.reserve.global.redis.RedisNamespace;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.data.redis.connection.RedisStandaloneConfiguration;
import org.springframework.data.redis.connection.lettuce.LettuceConnectionFactory;
import org.springframework.data.redis.core.StringRedisTemplate;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;

import static java.util.concurrent.TimeUnit.SECONDS;
import static kr.it.reserve.assistant.LocalAiFailure.Reason.*;
import static org.assertj.core.api.Assertions.*;

@EnabledIfEnvironmentVariable(named = "RESERVE_AI_REDIS_TEST", matches = "1")
@Timeout(45)
class LocalAiPilotRedisTest {
    private static final String IMAGE = "redis@sha256:5f2e6a105b2a8cc721911d5d29aadb032c25fe55b43e829e3d03413753ff47c2";
    private static final String NAME = "reserve-ai-redis-test-" + UUID.randomUUID().toString().substring(0, 8);
    private static final String KEY_PREFIX = RedisNamespace.PRODUCTION.prefix() + "{ai-store-search}:";
    private static LettuceConnectionFactory operatorFactory;
    private static LettuceConnectionFactory appFactory;
    private static StringRedisTemplate operator;
    private static StringRedisTemplate app;
    private static boolean owned;

    @BeforeAll
    static void startRedis() throws Exception {
        String adminPassword = UUID.randomUUID().toString();
        String appPassword = UUID.randomUUID().toString();
        String rules = Files.readString(Path.of("../scripts/redis-app.rules")).replaceAll("\\s+", " ").strip();
        docker(null, "run", "--pull=never", "--rm", "-d", "--name", NAME, "--label", "kr.it.reserve.isolated-test-owner=" + NAME,
                "--user", "999:999", "--read-only", "--cap-drop=ALL", "--security-opt=no-new-privileges:true",
                "--memory=128m", "--pids-limit=64", "--tmpfs", "/tmp:rw,noexec,nosuid,size=8m,uid=999,gid=999",
                "--tmpfs", "/data:rw,noexec,nosuid,size=8m,uid=999,gid=999",
                "-p", "127.0.0.1::6379", IMAGE, "sh", "-c", "while [ ! -f /tmp/ai-test.conf ]; do sleep 0.1; done; exec redis-server /tmp/ai-test.conf");
        owned = true;
        docker("bind 0.0.0.0\nprotected-mode yes\nsave \"\"\nappendonly no\nmaxmemory 64mb\nmaxmemory-policy noeviction\n"
                        + "user default on >" + adminPassword + " ~* &* +@all\n"
                        + "user reserve_app " + rules + " >" + appPassword + "\n",
                "exec", "-i", NAME, "sh", "-c", "umask 077; cat > /tmp/ai-test.next && mv /tmp/ai-test.next /tmp/ai-test.conf");
        String binding = docker(null, "port", NAME, "6379/tcp");
        assertThat(binding).matches("127\\.0\\.0\\.1:[0-9]+");
        int port = Integer.parseInt(binding.substring(binding.lastIndexOf(':') + 1));
        operatorFactory = factory(port, "default", adminPassword);
        appFactory = factory(port, "reserve_app", appPassword);
        operator = new StringRedisTemplate(operatorFactory);
        app = new StringRedisTemplate(appFactory);
        for (int i = 0; i < 50; i++) {
            try (var connection = appFactory.getConnection()) { if ("PONG".equals(connection.ping())) return; }
            catch (RuntimeException waiting) { Thread.sleep(100); }
        }
        throw new IllegalStateException("Disposable AI Redis did not start");
    }

    @AfterAll
    static void stopRedis() throws Exception {
        try {
            if (appFactory != null) appFactory.destroy();
            if (operatorFactory != null) operatorFactory.destroy();
        } finally {
            if (owned) docker(null, "stop", NAME);
        }
    }

    @Test
    void sharesTheGrantAcrossServersAndRequiresAValidSeed() throws Exception {
        Instant now = Instant.now();
        Instant expiry = now.plusSeconds(3600);
        String grant = KEY_PREFIX + "grant:" + expiry.getEpochSecond();
        var blue = new LocalAiTurnLimits(app, RedisNamespace.PRODUCTION, expiry, expiry.minusSeconds(60), 4, Clock.systemUTC());
        var green = new LocalAiTurnLimits(app, RedisNamespace.PRODUCTION, expiry, expiry.minusSeconds(60), 4, Clock.systemUTC());

        assertThat(blue.providerAvailable()).isFalse();
        rejects(() -> reserveProvider(blue, 7), CREDIT_GRANT_UNAVAILABLE);
        reserveLookup(blue, 7);
        assertThat(operator.opsForValue().get(grant)).isNull();
        operator.opsForValue().set(grant, "0");
        rejects(() -> reserveProvider(green, 7), CREDIT_GRANT_UNAVAILABLE);
        operator.opsForValue().set(grant, "0", Duration.ofHours(1));
        assertThat(blue.providerAvailable()).isTrue();
        var id = UUID.randomUUID();
        var release = blue.acquire(7, id);
        try {
            rejects(() -> green.acquire(7, UUID.randomUUID()), LOCAL_BUSY);
            green.reserveLookup(7, id);
        } finally {
            release.run();
        }
        assertThatThrownBy(() -> green.acquire(7, id)).isInstanceOf(BusinessException.class);
        for (int i = 0; i < 8; i++) reserveLookup(i % 2 == 0 ? blue : green, 71);
        rejects(() -> reserveLookup(blue, 71), TURN_RATE);
        assertThat(operator.opsForZSet().zCard(KEY_PREFIX + "member:71:lookup-attempts")).isEqualTo(8L);
        assertThat(operator.opsForValue().get(grant)).isEqualTo("0");
        reserveProvider(blue, 72);
        reserveProvider(green, 72);
        reserveProvider(blue, 72);
        assertThatThrownBy(() -> reserveProvider(green, 72)).isInstanceOfSatisfying(LocalAiFailure.class, failure -> {
            assertThat(failure.reason()).isEqualTo(PROVIDER_MINUTE);
            assertThat(failure.retryAfterSeconds()).isBetween(1L, 60L);
            assertThat(failure.getMessage()).contains("3건", "뒤에 다시");
        });
        assertThat(operator.opsForValue().get(grant)).isEqualTo("3");

        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            var start = new CountDownLatch(1);
            var first = executor.submit(() -> acquireAfter(start, blue, 8));
            var second = executor.submit(() -> acquireAfter(start, green, 9));
            start.countDown();
            assertThat(Arrays.asList(first.get(4, SECONDS), second.get(4, SECONDS))).containsExactlyInAnyOrder(true, false);
        }
        assertThat(operator.opsForValue().get(grant)).isEqualTo("4");
        assertThat(green.providerAvailable()).isFalse();
        rejects(() -> reserveProvider(green, 10), CREDIT_GRANT_LIMIT);
        reserveLookup(green, 10);
        assertThat(operator.opsForValue().get(RedisNamespace.LOCAL.prefix() + "{ai-store-search}:grant:" + expiry.getEpochSecond())).isNull();

        var slowClock = new LocalAiTurnLimits(app, RedisNamespace.PRODUCTION, expiry, now.minusSeconds(1), 4,
                Clock.fixed(now.minusSeconds(3), ZoneOffset.UTC));
        rejects(() -> slowClock.acquire(11, UUID.randomUUID()), CREDIT_WINDOW_CLOSED);
        operator.delete(grant);
        rejects(() -> reserveProvider(green, 11), CREDIT_GRANT_UNAVAILABLE);
        blue.stopForCredits();
        rejects(() -> reserveProvider(green, 11), CREDIT_PAUSED);
        reserveLookup(green, 11);
        var restarted = new LocalAiTurnLimits(app, RedisNamespace.PRODUCTION, expiry, expiry.minusSeconds(60), 4, Clock.systemUTC());
        assertThat(restarted.providerAvailable()).isFalse();
        rejects(() -> reserveProvider(restarted, 12), CREDIT_PAUSED);
    }

    @Test
    void countsOnlyOneAcceptedRetryAfterAConfirmedMinuteLimit() {
        Instant expiry = Instant.now().plusSeconds(600);
        operator.opsForValue().set(KEY_PREFIX + "grant:" + expiry.getEpochSecond(), "0", Duration.ofMinutes(10));
        var limits = new LocalAiTurnLimits(app, RedisNamespace.PRODUCTION, expiry, expiry, 5, Clock.systemUTC());
        long member = 27L;
        var first = UUID.randomUUID();
        var second = UUID.randomUUID();
        var denied = UUID.randomUUID();
        var retry = UUID.randomUUID();
        String attempts = KEY_PREFIX + "member:" + member + ":attempts";
        reserveProvider(limits, member, first);
        reserveProvider(limits, member, second);
        reserveProvider(limits, member);
        rejects(() -> reserveProvider(limits, member, denied), PROVIDER_MINUTE);
        assertThat(operator.opsForZSet().zCard(attempts)).isEqualTo(3L);
        // 격리 Redis에서 최초 시도만 분당 창 밖으로 옮기고 요청 ID의 중복 보호는 유지한다.
        operator.opsForZSet().add(attempts, first.toString(), Instant.now().minusSeconds(65).toEpochMilli());
        rejects(() -> reserveProvider(limits, member, denied), TURN_DUPLICATE);
        reserveProvider(limits, member, retry);
        rejects(() -> reserveProvider(limits, member, retry), TURN_DUPLICATE);
        assertThat(operator.opsForZSet().zCard(attempts)).isEqualTo(4L);
    }

    @Test
    void followUpsKeepTheRollingDailyLookupLimit() {
        Instant expiry = Instant.now().plusSeconds(600);
        var limits = new LocalAiTurnLimits(app, RedisNamespace.PRODUCTION, expiry, expiry, 5, Clock.systemUTC());
        String attempts = KEY_PREFIX + "member:73:lookup-attempts";
        for (int i = 0; i < 19; i++) {
            operator.opsForZSet().add(attempts, UUID.randomUUID().toString(), Instant.now().minusSeconds(90 + i).toEpochMilli());
        }
        reserveLookup(limits, 73);
        rejects(() -> reserveLookup(limits, 73), LOCAL_DAY);
        assertThat(operator.opsForZSet().zCard(attempts)).isEqualTo(20L);
    }

    private static void reserveProvider(LocalAiTurnLimits limits, long member) {
        reserveProvider(limits, member, UUID.randomUUID());
    }

    private static void reserveProvider(LocalAiTurnLimits limits, long member, UUID id) {
        var release = limits.acquire(member, id);
        try { limits.reserveProvider(member, id); }
        finally { release.run(); }
    }

    private static void reserveLookup(LocalAiTurnLimits limits, long member) {
        var id = UUID.randomUUID();
        var release = limits.acquire(member, id);
        try { limits.reserveLookup(member, id); }
        finally { release.run(); }
    }

    private static boolean acquireAfter(CountDownLatch start, LocalAiTurnLimits limits, long member) throws InterruptedException {
        assertThat(start.await(4, SECONDS)).isTrue();
        try {
            reserveProvider(limits, member);
            return true;
        } catch (LocalAiFailure denied) {
            assertThat(denied.reason()).isEqualTo(CREDIT_GRANT_LIMIT);
            return false;
        }
    }

    @Test
    void checksBothTokenWindowsWithIsolatedMembersAndIdempotentCharges() {
        String prefix = RedisNamespace.LOCAL.prefix() + "{ai-store-search}:";
        String key = prefix + "member:35:pro-credits:v1";
        var wallet = new LocalAiCredits(operator, prefix);
        UUID id = UUID.randomUUID();
        var initial = wallet.record(35, id, LocalAiCredits.FIVE_HOURS);
        assertThat(wallet.record(35, id, LocalAiCredits.FIVE_HOURS)).isEqualTo(initial);
        assertThat(wallet.balance(36).weekUsed()).isZero();
        rejects(() -> wallet.record(35, UUID.randomUUID(), 1), CREDIT_FIVE_HOURS);
        rejects(() -> wallet.requireAvailable(35), CREDIT_FIVE_HOURS);
        rejects(() -> wallet.record(35, id, 1), CREDIT_GRANT_UNAVAILABLE);
        long earlier = System.currentTimeMillis() - Duration.ofHours(6).toMillis();
        operator.opsForZSet().add(key, id + ":" + LocalAiCredits.FIVE_HOURS, earlier);
        assertThat(wallet.balance(35).fiveHoursUsed()).isZero();
        for (int i = 0; i < 4; i++) {
            operator.opsForZSet().add(key, UUID.randomUUID() + ":" + LocalAiCredits.FIVE_HOURS, earlier);
        }
        rejects(() -> wallet.requireAvailable(35), CREDIT_WEEK);
        rejects(() -> wallet.record(35, UUID.randomUUID(), 1), CREDIT_WEEK);
        operator.opsForZSet().add(key, id + ":" + LocalAiCredits.FIVE_HOURS, earlier - Duration.ofDays(7).toMillis());
        assertThat(wallet.record(35, UUID.randomUUID(), 1).weekUsed()).isEqualByComparingTo("240.000001");
        assertThat(operator.getExpire(key)).isBetween(604790L, 604800L);
    }

    private static void rejects(Runnable action, LocalAiFailure.Reason reason) {
        assertThatThrownBy(action::run).isInstanceOfSatisfying(LocalAiFailure.class, failure -> assertThat(failure.reason()).isEqualTo(reason));
    }

    private static LettuceConnectionFactory factory(int port, String user, String password) {
        var config = new RedisStandaloneConfiguration("127.0.0.1", port);
        config.setUsername(user);
        config.setPassword(password);
        var factory = new LettuceConnectionFactory(config);
        factory.afterPropertiesSet();
        factory.start();
        return factory;
    }

    private static String docker(String input, String... arguments) throws Exception {
        var command = new ArrayList<String>();
        command.add("docker");
        command.addAll(Arrays.asList(arguments));
        var process = new ProcessBuilder(command).redirectErrorStream(true).start();
        try (var stdin = process.getOutputStream()) {
            if (input != null) stdin.write(input.getBytes(StandardCharsets.UTF_8));
        }
        if (!process.waitFor(15, SECONDS) || process.exitValue() != 0) {
            process.destroyForcibly();
            throw new IllegalStateException("Disposable AI Redis command failed: " + arguments[0]);
        }
        return new String(process.getInputStream().readAllBytes(), StandardCharsets.UTF_8).strip();
    }
}
