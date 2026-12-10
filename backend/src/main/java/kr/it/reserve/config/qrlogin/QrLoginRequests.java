package kr.it.reserve.config.qrlogin;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import kr.it.reserve.global.error.AuthException;
import kr.it.reserve.global.redis.RedisNamespace;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DataAccessException;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.script.DefaultRedisScript;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;

import java.time.Duration;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.function.Supplier;

@Component
public class QrLoginRequests {
    static final int LIFETIME_SECONDS = 120;
    static final int POLL_SECONDS = 5;
    private static final int LOCAL_CAPACITY = 1024;
    // TTL을 보존하고 같은 상태를 읽은 요청 중 하나만 승인하거나 소비할 수 있어요.
    private static final DefaultRedisScript<Long> REPLACE = new DefaultRedisScript<>("""
            if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
            if ARGV[2] == '' then return redis.call('DEL', KEYS[1]) end
            redis.call('SET', KEYS[1], ARGV[2], 'KEEPTTL')
            return 1
            """, Long.class);

    record Approval(long memberId, String sessionId, int authVersion) { }
    record Request(String proofHash, String displayCode, long expiresAt, boolean rememberMe, Approval approval) {
        Request approvedBy(Approval actor) { return new Request(proofHash, displayCode, expiresAt, rememberMe, actor); }
        long validUntil() { return approval == null ? expiresAt : expiresAt + POLL_SECONDS * 1000L; }
    }

    private final Map<String, Request> localRequests = new HashMap<>();
    private final ObjectMapper mapper;
    private final StringRedisTemplate redis;
    private final RedisNamespace namespace;
    private final boolean local;
    private final boolean enabled;

    public QrLoginRequests(ObjectMapper mapper, ObjectProvider<StringRedisTemplate> redisProvider,
            ObjectProvider<RedisNamespace> namespaceProvider, @Value("${server.env:prod}") String environment,
            @Value("${reserve.auth.qr-login.enabled:false}") boolean productionEnabled) {
        this.mapper = mapper;
        this.redis = redisProvider.getIfAvailable();
        this.namespace = namespaceProvider.getIfAvailable();
        local = "local".equals(environment);
        enabled = local || (productionEnabled && redis != null && namespace == RedisNamespace.PRODUCTION);
    }

    public boolean enabled() { return enabled; }
    boolean local() { return local; }

    boolean create(String id, Request request, long now) {
        if (!enabled) throw unavailable();
        if (!local) return inRedis(() -> Boolean.TRUE.equals(redis.opsForValue().setIfAbsent(key(id), write(request),
                Duration.ofSeconds(LIFETIME_SECONDS + POLL_SECONDS))));
        synchronized (localRequests) {
            localRequests.values().removeIf(value -> value.validUntil() <= now);
            if (localRequests.size() >= LOCAL_CAPACITY) throw unavailable();
            return localRequests.putIfAbsent(id, request) == null;
        }
    }

    Request current(String id, long now) {
        if (!enabled) throw unavailable();
        Request request;
        if (local) {
            synchronized (localRequests) { request = localRequests.get(id); }
        } else {
            request = inRedis(() -> read(redis.opsForValue().get(key(id))));
        }
        return request != null && request.validUntil() > now ? request : null;
    }

    boolean replace(String id, Request expected, Request next, long now) {
        if (!enabled) throw unavailable();
        if (expected.validUntil() <= now) return false;
        if (!local) return inRedis(() -> Long.valueOf(1).equals(redis.execute(REPLACE, List.of(key(id)),
                write(expected), next == null ? "" : write(next))));
        synchronized (localRequests) {
            if (!Objects.equals(expected, localRequests.get(id))) return false;
            if (next != null) localRequests.put(id, next);
            else localRequests.remove(id);
            return true;
        }
    }

    private String key(String id) { return namespace.prefix() + "auth:qr:" + id; }

    private String write(Request request) {
        try { return mapper.writeValueAsString(request); }
        catch (JsonProcessingException exception) { throw unavailable(); }
    }

    private Request read(String value) {
        if (value == null) return null;
        try { return mapper.readValue(value, Request.class); }
        catch (JsonProcessingException exception) { throw unavailable(); }
    }

    private <T> T inRedis(Supplier<T> action) {
        try { return action.get(); }
        catch (DataAccessException exception) { throw unavailable(); }
    }

    private static AuthException unavailable() {
        return new AuthException("QR 로그인을 잠시 이용할 수 없어요.", HttpStatus.SERVICE_UNAVAILABLE);
    }
}
