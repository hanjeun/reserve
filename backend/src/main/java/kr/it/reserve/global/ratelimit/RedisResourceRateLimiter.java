package kr.it.reserve.global.ratelimit;

import kr.it.reserve.global.redis.RedisFailureBackoff;
import kr.it.reserve.global.redis.RedisNamespace;
import org.springframework.core.io.ClassPathResource;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.script.DefaultRedisScript;
import org.springframework.scripting.support.ResourceScriptSource;

import java.util.ArrayList;
import java.util.List;

import static kr.it.reserve.global.ratelimit.ResourceRateLimiter.*;

public final class RedisResourceRateLimiter {
    private final StringRedisTemplate redis;
    private final RedisFailureBackoff backoff;
    private final String prefix;
    private final DefaultRedisScript<Long> script = new DefaultRedisScript<>();

    public RedisResourceRateLimiter(StringRedisTemplate redis, RedisFailureBackoff backoff, RedisNamespace namespace) {
        this.redis = redis;
        this.backoff = backoff;
        prefix = namespace.prefix() + "resource-limits:v1:";
        script.setScriptSource(new ResourceScriptSource(new ClassPathResource("redis/resource-rate-limit.lua")));
        script.setResultType(Long.class);
    }

    long acquire(String subject, String category, String receipt, Usage usage, List<Window> windows, boolean upload) {
        if (!backoff.available()) throw ResourceLimitException.unavailable();
        var arguments = new ArrayList<String>();
        arguments.add(category);
        arguments.add(receipt);
        arguments.add(String.valueOf(usage.files()));
        arguments.add(String.valueOf(usage.bytes()));
        arguments.add(String.valueOf(HISTORY_MILLIS));
        arguments.add(String.valueOf(upload ? UPLOAD_LEASE_MILLIS : 0));
        arguments.add(String.valueOf(MAX_ACTIVE_UPLOADS));
        arguments.add(String.valueOf(UPLOAD_RETRY_MILLIS));
        for (Window window : windows) {
            arguments.add(window.measure().name());
            arguments.add(String.valueOf(window.millis()));
            arguments.add(String.valueOf(window.capacity()));
            arguments.add(window.sameCategory() ? "1" : "0");
        }

        try {
            Long wait = redis.execute(script, List.of(key(subject, "events"), key(subject, "active")), arguments.toArray());
            if (wait == null || wait < 0 || wait > HISTORY_MILLIS) {
                throw new IllegalStateException("Invalid shared resource rate limit result");
            }
            return wait;
        } catch (RuntimeException failure) {
            backoff.failed(failure);
            throw ResourceLimitException.unavailable();
        }
    }

    void release(String subject, String receipt) {
        try {
            redis.opsForZSet().remove(key(subject, "active"), receipt);
        } catch (RuntimeException failure) {
            backoff.failed(failure);
        }
    }

    private String key(String subject, String part) {
        return prefix + "{" + subject + "}:" + part;
    }
}
